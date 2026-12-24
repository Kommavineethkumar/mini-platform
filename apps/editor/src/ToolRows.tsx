import { type ComponentChild, toChildArray } from "preact";
import { useRef, useState } from "preact/hooks";
import { MenuItem } from "@mini/kit";

/** With more of them than this, the rest wait behind one row that opens them in place (SIMPLE_FIRST: a menu stays short). */
const AT_REST = 4;

/** The rows of the More menu that come and go with the file and the labs. What does not apply is false. */
export function ToolRows({ rows }: { rows: ComponentChild[] }) {
  const [all, setAll] = useState(false);
  const rest = useRef<HTMLDivElement>(null), shown = toChildArray(rows);
  if (shown.length <= AT_REST + 1) return <>{shown}</>;
  const unfold = () => {
    setAll(true);
    // The row that was pressed is gone: go on from the first one it opened.
    requestAnimationFrame(() => rest.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus());
  };
  return <>
    {shown.slice(0, AT_REST)}
    {all ? <div ref={rest} style={{ display: "contents" }}>{shown.slice(AT_REST)}</div> : <MenuItem icon="more" onClick={unfold}>More tools…</MenuItem>}
  </>;
}
