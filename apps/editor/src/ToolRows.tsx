import { type ComponentChild, type ComponentChildren, type VNode, toChildArray } from "preact";
import { useRef, useState } from "preact/hooks";
import { MenuItem } from "@mini/kit";

/** The rows of the More menu that come and go with the file and the labs (what does not apply is false): the first `atRest` of them, and the rest, which waits behind its last row. */
export function toolRows(rows: ComponentChild[], atRest: number): [shown: ComponentChild[], rest: ComponentChild[]] {
  const all = toChildArray(rows);
  return all.length <= atRest + 1 ? [all, []] : [all.slice(0, atRest), all.slice(atRest)];
}

/** The last row of the More menu, when it has more than a menu should show (SIMPLE_FIRST): it opens the rarer rows in its place. */
export function MoreRows({ children }: { children?: ComponentChildren }): VNode | null {
  const [all, setAll] = useState(false), list = useRef<HTMLDivElement>(null);
  if (!toChildArray(children).length) return null;
  // The row that was pressed is gone: go on from the first one it opened.
  const open = () => { setAll(true); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus()); };
  return all ? <div ref={list} style={{ display: "contents" }}>{children}</div> : <MenuItem icon="more" onClick={open}>More…</MenuItem>;
}
