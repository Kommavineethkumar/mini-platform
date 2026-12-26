// The sheet a live surface is drawn on: what it holds comes in behind the pen (pen.ts) until all of it is there.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { createPen, type Pen } from "./pen";
import "./pen.css";

export interface DrawnSheetProps {
  children?: ComponentChildren;
  /** Nothing more comes: the pen draws the rest and leaves. */
  ended: boolean;
  /** The person goes on from here: the pen ends at the first field that is empty. */
  turn?: boolean;
  /** Called once, when everything stands. */
  onRest?: () => void;
}

/**
 * Draws its children as they come. Give the returned `onDrawn` of `useDrawnSheet` to every <Surface> in it. A surface that
 * was whole when the sheet was made (an opened chat) needs no sheet: use the surface by itself.
 */
export function useDrawnSheet() {
  const pen = useRef<Pen | undefined>(undefined);
  const onDrawn = useCallback(() => pen.current?.look(), []);
  return { pen, onDrawn };
}

export function DrawnSheet({ children, ended, turn, onRest, sheet }: DrawnSheetProps & { sheet: ReturnType<typeof useDrawnSheet> }) {
  const host = useRef<HTMLDivElement>(null);
  const caret = useRef<HTMLSpanElement>(null);
  const rest = useRef(onRest);
  rest.current = onRest;
  useLayoutEffect(() => {
    if (!host.current || !caret.current) return;
    const pen = createPen(host.current, caret.current, () => rest.current?.());
    sheet.pen.current = pen;
    pen.look();
    return () => {
      sheet.pen.current = undefined;
      pen.dispose();
    };
  }, []);
  useLayoutEffect(() => sheet.pen.current?.look());
  useEffect(() => {
    if (ended) sheet.pen.current?.end(turn === true);
  }, [ended]);
  return (
    <div class="genui-paper">
      <div ref={host} class="genui-sheet">
        <div>{children}</div>
      </div>
      {/* Beside the sheet, not in it: the sheet is cut off where the drawing ends, and the light of the pen is not. */}
      <span ref={caret} class="genui-pen" aria-hidden="true" />
    </div>
  );
}
