// Pour (Labs): the hovering Add menu at the top of the board. Its tiles are the board's own shape tools (the same `create`
// the toolbar's click-to-place runs), and each new shape pours out of the pill into the middle of the view. Dragging a
// selection onto the pill keeps a copy in the pocket (the shapes stay on the board); from the pocket it pours back out.
// The pocket lives while the board is open; nothing of it is stored or sent.
import type { ComponentChild, JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { PourMenu, frameHidden, pourLab, usePourPocket, type CollabPeerLike, type PourHandle, type PourTile, type RectLike } from "@mini/kit";
import { boundsOfAll } from "./fit";
import { DEFAULT_SIZE, KINDS, type BoxKind } from "./kinds";
import { topLevel, type DocOp, type Rect, type ShapeId } from "./model";
import { pieceBounds, pieceLabel, pieceOf, pourOps, type BoardPiece } from "./pourBoard";
import type { Layout } from "./spatial";
import type { Mode } from "./tools";

/** The board's tiles, in order: the six most used shapes, the rest behind More. A connector needs two ends, so it stays a tool. */
export const POUR_KINDS: readonly BoxKind[] = ["sticky", "text", "rect", "ellipse", "frame", "diamond", "pill", "hexagon", "cylinder"];

/** A small picture of each kind, drawn in the tile's colour. */
const GLYPH: Record<BoxKind, ComponentChild> = {
  sticky: <path d="M5 4h14v11l-5 5H5z M14 20v-5h5" />,
  text: <path d="M5 6V4h14v2 M12 4v16 M9 20h6" />,
  rect: <rect x="3" y="6" width="18" height="12" rx="2" />,
  ellipse: <ellipse cx="12" cy="12" rx="9" ry="7" />,
  frame: <path d="M7 3v18 M17 3v18 M3 7h18 M3 17h18" />,
  diamond: <path d="M12 3l9 9-9 9-9-9z" />,
  pill: <rect x="2" y="8" width="20" height="8" rx="4" />,
  hexagon: <path d="M7 4h10l5 8-5 8H7l-5-8z" />,
  cylinder: <path d="M5 6c0-3 14-3 14 0v12c0 3-14 3-14 0z M5 6c0 3 14 3 14 0" />,
};
const glyph = (kind: BoxKind) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{GLYPH[kind]}</svg>
);

export interface BoardPourArgs {
  /** A new room or a same-room replacement gets a new ephemeral pocket. */
  room: object | null;
  generation: number;
  /** Capture the current board, so a deferred menu choice can't write into its successor. */
  target(): (() => boolean) | null;
  readOnly: boolean;
  peers: readonly CollabPeerLike[];
  stageRef: RefObject<HTMLDivElement>;
  vpRef: { current: { x: number; y: number; zoom: number } };
  store: { current: Layout };
  selRef: { current: ShapeId[] };
  mode: { current: Mode };
  /** Cancels a drag: it puts the shapes back where they were. */
  cancelDrag(): void;
  create(kind: BoxKind, rect: Rect): void;
  commit(ops: DocOp[]): boolean;
  fits(more: number): boolean;
  nextId(): ShapeId;
  setSelection(ids: ShapeId[]): void;
  say(text: string): void;
}

/** The menu for the stage, or null while the switch is off (or the board is view only). */
export function useBoardPour(a: BoardPourArgs): JSX.Element | null {
  const [{ on, epoch }, setLab] = useState(() => {
    try { return { on: pourLab(mini.settings), epoch: 0 }; }
    catch { return { on: false, epoch: 0 }; /* not hosted yet */ }
  });
  const lab = useRef({ on, epoch });
  useEffect(() => {
    const off = mini.on("settings", (s) => {
      const on = pourLab(s);
      if (on === lab.current.on) return;
      // Retire accepted but deferred tiles even if Off and On share a render.
      lab.current = { on, epoch: lab.current.epoch + 1 };
      setLab(lab.current);
    });
    return () => { off(); lab.current = { ...lab.current, epoch: lab.current.epoch + 1 }; };
  }, []);
  const previous = useRef<{ on: boolean; room: BoardPourArgs["room"]; generation: number; stage: HTMLDivElement | null } | null>(null);
  const stage = a.stageRef.current;
  const was = previous.current;
  // Turning the Lab off removes the dock too, so the ordinary dismissal's Add pill is no longer a destination.
  const owner = !on && was?.on && !a.readOnly && was.room === a.room && was.generation === a.generation && stage === was.stage
    ? stage?.ownerDocument.activeElement : null;
  const dock = owner?.closest(".pour-dock");
  const canvas = dock && dock.parentElement === stage ? stage?.querySelector("canvas") : null;
  const target = canvas && owner?.isConnected ? a.target() : null;
  useLayoutEffect(() => {
    previous.current = { on, room: a.room, generation: a.generation, stage: a.stageRef.current };
    if (!owner || owner.isConnected || !canvas?.isConnected || canvas.parentElement !== stage || !target?.()) return;
    const doc = canvas.ownerDocument;
    if (owner.ownerDocument !== doc || doc.activeElement !== doc.body || !doc.hasFocus() ||
      frameHidden(doc) || canvas.closest("[hidden], [inert]")) return;
    canvas.focus({ preventScroll: true });
  });
  const visit = useRef({ room: a.room, generation: a.generation, key: 0 });
  if (visit.current.room !== a.room || visit.current.generation !== a.generation) {
    visit.current = { room: a.room, generation: a.generation, key: visit.current.key + 1 };
  }
  return <BoardPour key={visit.current.key} args={a} live={on && !a.readOnly}
    tileVisitIsCurrent={() => lab.current.on && lab.current.epoch === epoch} />;
}

function BoardPour({ args: a, live, tileVisitIsCurrent }: { args: BoardPourArgs; live: boolean; tileVisitIsCurrent: () => boolean }): JSX.Element | null {
  const pocket = usePourPocket<BoardPiece>();
  const handle = useRef<PourHandle | null>(null);
  const args = useRef(a);
  args.current = a;
  const target = a.target();
  const visitTarget = useRef(target);
  visitTarget.current = target;
  const current = () => target?.() === true;

  // A world box on screen: where the stage is, plus where the view is.
  const onScreen = (r: Rect): RectLike | null => {
    const stage = args.current.stageRef.current?.getBoundingClientRect(), v = args.current.vpRef.current;
    return stage ? { x: stage.left + (r.x - v.x) * v.zoom, y: stage.top + (r.y - v.y) * v.zoom, w: r.w * v.zoom, h: r.h * v.zoom } : null;
  };
  /** The world point in the middle of the view. */
  const middle = () => {
    const stage = args.current.stageRef.current, v = args.current.vpRef.current;
    return { x: v.x + (stage?.clientWidth ?? 0) / 2 / v.zoom, y: v.y + (stage?.clientHeight ?? 0) / 2 / v.zoom };
  };

  const keepOf = (ids: readonly ShapeId[], by = { x: 0, y: 0 }) => {
    const layout = args.current.store.current, piece = pieceOf(layout, ids);
    if (!piece) return null;
    const b = boundsOfAll(layout, topLevel(layout.tree, [...ids]));
    const from = b ? onScreen({ ...b, x: b.x + by.x, y: b.y + by.y }) : null;
    return { item: { id: `piece:${Date.now().toString(36)}:${piece.top.join(",")}`, label: pieceLabel(piece), data: piece }, from };
  };

  // Drink-in: the board draws its own drags, so a drag of the selection asks the pill where it is and lights it.
  useEffect(() => {
    if (!live) return;
    const win = args.current.stageRef.current?.ownerDocument.defaultView;
    if (!win) return;
    const dragging = () => { const m = args.current.mode.current; return m.kind === "dragging" && m.moved ? m : null; };
    const move = (e: PointerEvent) => { if (dragging()) handle.current?.thirsty(!!handle.current?.over(e.clientX, e.clientY)); };
    const up = (e: PointerEvent) => {
      const m = dragging(), h = handle.current;
      if (!m || !h) return;
      h.thirsty(false);
      if (visitTarget.current?.() !== true) return;
      if (!h.over(e.clientX, e.clientY)) return;
      const d = keepOf(m.ids, { x: m.dx, y: m.dy });
      // The shapes go back to where they were: the pocket keeps a copy and the board keeps its shapes.
      args.current.cancelDrag();
      if (d) h.drink(d);
    };
    win.addEventListener("pointermove", move, true);
    win.addEventListener("pointerup", up, true);
    return () => { win.removeEventListener("pointermove", move, true); win.removeEventListener("pointerup", up, true); };
  }, [live]);

  if (!live) return null;

  const tiles: PourTile[] = POUR_KINDS.map((kind) => ({
    id: kind,
    label: KINDS[kind].name,
    icon: glyph(kind),
    hint: `Shortcut: ${KINDS[kind].tool.key.toUpperCase()}`,
    run: () => {
      if (!tileVisitIsCurrent() || !current()) return null;
      const size = DEFAULT_SIZE[kind], c = middle();
      const rect = { x: Math.round(c.x - size.w / 2), y: Math.round(c.y - size.h / 2), ...size };
      args.current.create(kind, rect);
      return onScreen(rect);
    },
  }));

  return (
    <PourMenu<BoardPiece>
      tiles={tiles}
      label="Add to this board"
      peers={a.peers}
      handle={handle}
      pocket={{
        items: pocket.items,
        empty: pocket.empty,
        isCurrent: () => tileVisitIsCurrent() && current(),
        announceSuccess: false,
        pour: (item) => {
          if (!tileVisitIsCurrent() || !current()) return null;
          const { store, fits, commit, nextId, setSelection } = args.current;
          const piece = item.data;
          if (!fits(piece.shapes.length)) return null;
          const { doc, tree } = store.current;
          const { ops, ids } = pourOps(doc, tree, piece, nextId, middle());
          if (!commit(ops)) return null;
          setSelection(ids);
          // Admission to the board, not the availability of an animation target, owns this cue.
          args.current.say(`Poured back ${item.label}.`);
          const b = pieceBounds(piece), c = middle();
          return onScreen({ x: c.x - b.w / 2, y: c.y - b.h / 2, w: b.w, h: b.h });
        },
      }}
      drink={{
        keep: pocket.keep,
        selection: () => {
          const n = topLevel(args.current.store.current.tree, args.current.selRef.current).length;
          return n ? (n === 1 ? "Keep the selected shape in the pocket" : `Keep the ${n} selected shapes in the pocket`) : null;
        },
        takeSelection: () => keepOf(args.current.selRef.current),
      }}
    />
  );
}
