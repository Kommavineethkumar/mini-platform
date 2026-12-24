// The last row of the Editor's More menu while the rows about git are in it: it opens the rarer ones in its place.
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { MenuItem } from "@mini/kit";

export function MoreRows({ children }: { children?: ComponentChildren }) {
  const [all, setAll] = useState(false), list = useRef<HTMLDivElement>(null);
  // The row that was pressed is gone: go on from the first one it opened.
  const open = () => { setAll(true); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus()); };
  return all ? <div ref={list} style={{ display: "contents" }}>{children}</div> : <MenuItem icon="more" onClick={open}>More…</MenuItem>;
}
