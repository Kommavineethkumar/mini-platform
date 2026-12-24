import { useEffect, useState } from "preact/hooks";
import type { GridLink } from "./link";

/** The status bar's line for a table: a leaf, so moving through cells does not draw the app again. */
export function GridStatus({ link }: { link: GridLink }) {
  const [line, setLine] = useState(() => link.status);
  useEffect(() => { setLine(link.status); return link.onStatus(() => setLine(link.status)); }, [link]);
  return <span class="sb g-status">{line}</span>;
}
