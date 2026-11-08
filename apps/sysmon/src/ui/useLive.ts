import { useEffect, useState } from "preact/hooks";
import type { Live } from "../live";

/** Re-renders when the feed changes. */
export function useLive(live: Live): Live {
  const [, bump] = useState(0);
  useEffect(() => live.subscribe(() => bump((n) => n + 1)), [live]);
  return live;
}
