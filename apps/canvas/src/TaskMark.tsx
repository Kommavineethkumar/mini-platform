// Where a task made from this board stands (boardTasks.ts): a small mark just below the shape's bottom-right corner, "Ben · Doing",
// then "Done" with a tick. Everyone on the board sees it, and pressing it opens the task on the Board. A task whose state cannot
// be read is "Task" and nothing more, and one that was deleted has no mark.
//
// It is the quiet pill of the "Made in Builder" mark (MadeMark.tsx, madeMark.css), placed the same way: the board's draw loop moves
// its plain wrapper (useDrawLoop.ts `placePins`), so a mark follows a pan, a zoom or a drag as it happens. Only the marks in view,
// and a screen around it, are in the page at all, so a board with thousands of shapes carries a few.
//
// TaskStand is the same words in a list, for a workshop's follow-ups.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { frameHidden, Icon, motionLevel } from "@mini/kit";
import { standingSentence, standingWords, type ShapeTask, type Standing } from "./boardTasks";
import type { Rect, ShapeId } from "./model";
import type { Viewport } from "./tools";
import "./madeMark.css";
import "./taskMark.css";

export interface ShownTask { shape: ShapeId; task: string; title: string; standing: Standing }

/** The marks to show: each made task whose shape is on the board, unless the Board no longer has it. */
export function shownTasks(links: ReadonlyMap<ShapeId, ShapeTask>, has: (id: ShapeId) => boolean, stand: (task: string) => Standing | undefined): ShownTask[] {
  const out: ShownTask[] = [];
  for (const l of links.values()) {
    if (l.state !== "made" || !has(l.shape)) continue;
    const standing = stand(l.task);
    if (standing && standing.is !== "gone") out.push({ shape: l.shape, task: l.task, title: standing.is === "known" ? standing.state.title || l.title : l.title, standing });
  }
  return out;
}

/** What the view shows and a screen on every side of it, so a mark is there before it is panned to. */
export function around(vp: Viewport, size: { w: number; h: number }): Rect {
  const w = size.w / vp.zoom, h = size.h / vp.zoom;
  return { x: vp.x - w, y: vp.y - h, w: w * 3, h: h * 3 };
}
export const meets = (a: Rect, b: Rect): boolean => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

/** Below this zoom the words would cover their neighbours: the mark is its icon, and its name still says the rest. */
export const WORDS_ZOOM = 0.45;

/** The stage's size, measured when it changes and never while the board is drawn. Null until it has one: every mark is shown then. */
export function useSize(ref: RefObject<HTMLElement>): { w: number; h: number } | null {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { const w = el.clientWidth, h = el.clientHeight; setSize(w && h ? { w, h } : null); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return size;
}

export function TaskMarks({ tasks, layer, place, stage, vp, bounds, open }: {
  /** Null while the links are still being read. */
  tasks: readonly ShownTask[] | null;
  /** The layer the draw loop places (useDrawLoop.ts `placePins`). */
  layer: RefObject<HTMLDivElement>;
  /** Place the marks now: after they change, before the frame paints. */
  place: () => void;
  stage: RefObject<HTMLElement>; vp: Viewport; bounds(id: ShapeId): Rect | undefined;
  open(task: ShownTask): void;
}) {
  const size = useSize(stage), focused = useRef<ShapeId | null>(null);
  // The shapes that had a mark before: one arrives only when its shape had none, and never because it was panned to.
  const had = useRef<ReadonlySet<ShapeId> | null>(null);
  const still = had.current === null || motionLevel() !== "full" || frameHidden();
  const arriving = new Set(still ? [] : (tasks ?? []).filter((t) => !had.current?.has(t.shape)).map((t) => t.shape));
  if (tasks) had.current = new Set(tasks.map((t) => t.shape));
  const view = size && around(vp, size);
  const shown = (tasks ?? []).filter((t) => { const b = bounds(t.shape); return !!b && (!view || meets(b, view) || focused.current === t.shape); });
  const small = vp.zoom < WORDS_ZOOM;
  const key = `${small}|${shown.map((t) => t.shape).join("|")}`;
  useLayoutEffect(() => { place(); }, [key]);
  if (!shown.length) return null;
  return (
    <div ref={layer} class="fb-pins made-pins task-pins" data-small={small ? "" : undefined}>
      {shown.map((t) => {
        const done = t.standing.is === "known" && t.standing.state.done;
        return (
          <div key={t.shape} class="pin-at" data-shape={t.shape}>
            <button type="button" class="made-mark task-mark" data-done={done ? "" : undefined} data-arriving={arriving.has(t.shape) ? "" : undefined}
              title={`${t.title}. Open it on the Board`} aria-label={["Task:", `${t.title}.`, standingSentence(t.standing), "Open it on the Board"].filter(Boolean).join(" ")}
              onAnimationEnd={(e) => { if (e.target === e.currentTarget) e.currentTarget.removeAttribute("data-arriving"); }}
              onFocus={() => { focused.current = t.shape; }} onBlur={() => { focused.current = null; }}
              onClick={() => open(t)}>
              <Icon name={done ? "check" : "kanban"} size={12} /><span>{standingWords(t.standing)}</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** Where one task stands, in a list. `was` is what the list says of it when that is not known. */
export function TaskStand({ standing, was }: { standing: Standing; was: string }) {
  if (standing.is === "unknown") return <>{was}</>;
  if (standing.is === "gone") return <>No longer on this Board</>;
  const { done, holder } = standing.state;
  return done
    ? <span class="task-stand" data-done=""><Icon name="check" size={12} /><span>{holder ? `Done · ${holder}` : "Done"}</span></span>
    : <span class="task-stand">{standingWords(standing)}</span>;
}
