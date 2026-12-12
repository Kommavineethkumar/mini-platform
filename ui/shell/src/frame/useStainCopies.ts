// Stain (Labs, off by default): the copies line, read while a card that shows it stays open. Round eighty-two read the
// Agent's line once, as Mini's own card opened (state/stainCopies.ts `readStainCopies`); round eighty-six asks again while
// the card stays open, so the line follows the run: a note it writes, or another send of it that starts or stops waiting.
// The Agent's runs tell their own views, not the shell, when their steps change, so the shell asks again gently: every
// `COPIES_REFRESH_MS` while the card is open, the lab is on and the window can be seen, and at once when the waiting requests
// change (another send of the run comes or goes). One ask at a time; the old lines stay until a new answer comes, and an
// answer with no line clears them. Closing the card or switching the lab off stops it. Words only, as before.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ApprovalRequest } from "@mini/types";
import { copiesAskFor, readStainCopies } from "../state/stainCopies";
import { pendingRequests } from "../state/store";
import type { StainCopyLines } from "./ApprovalCard";

/** How often an open card asks the Agent again (round eighty-six). */
export const COPIES_REFRESH_MS = 5_000;

const sameLines = (a: StainCopyLines | undefined, b: StainCopyLines | undefined): boolean => {
  if (!a || !b) return a === b;
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
};

const idsOf = (list: readonly Pick<ApprovalRequest, "id">[]) => list.map((x) => x.id).join("\n");

/**
 * The Agent's copies lines for request `r`'s marked `values` while `on` (the Stain lab), asked again while the caller stays
 * mounted. Undefined while there is nothing to show.
 */
export function useStainCopies(r: ApprovalRequest, values: readonly string[], on: boolean): StainCopyLines | undefined {
  const [lines, setLines] = useState<StainCopyLines | undefined>();
  const ask = on ? copiesAskFor(r) : undefined;
  const key = ask ? `${ask.run}\n${ask.request}\n${values.join("\n")}` : "";
  const latest = useRef(r);
  latest.current = r;
  useEffect(() => {
    setLines(undefined);
    if (!key) return;
    let live = true, busy = false, again = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      if (!live) return;
      if (busy) { again = true; return; }
      clearTimeout(timer);
      busy = true;
      readStainCopies(latest.current, values).then(
        (m) => { if (live) { const next = m.size ? m : undefined; setLines((prev) => (sameLines(prev, next) ? prev : next)); } },
        () => { /* the Agent is away: the lines stay as they were */ },
      ).finally(() => {
        busy = false;
        if (!live) return;
        if (again) { again = false; read(); } else timer = setTimeout(tick, COPIES_REFRESH_MS);
      });
    };
    // A hidden window asks nothing; it asks again on the next tick once it is seen.
    const tick = () => { if (typeof document !== "undefined" && document.hidden) timer = setTimeout(tick, COPIES_REFRESH_MS); else read(); };
    read();
    let ids = idsOf(pendingRequests.peek());
    const off = pendingRequests.subscribe((list) => { const now = idsOf(list); if (now !== ids) { ids = now; read(); } });
    return () => { live = false; clearTimeout(timer); off(); };
  }, [key]);
  return key ? lines : undefined;
}
