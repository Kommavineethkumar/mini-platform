import { useEffect, useState } from "preact/hooks";
import type { CollabScope } from "@mini/types";
import { whoCanAnswer, type Asked } from "../state/pollWaits";
import { readLists } from "../state/whoCanSeeStore";

/** Who a poll or a look back of one's own asks. The lists are read when `on`; until then, and without them, nobody. */
export function useWhoCanAnswer(scope: CollabScope, on: boolean): readonly Asked[] {
  const [asked, setAsked] = useState<readonly Asked[]>([]);
  useEffect(() => {
    if (!on) return;
    let up = true;
    readLists(scope).then((l) => { if (up) setAsked(whoCanAnswer(l, scope)); }, () => { /* said without it */ });
    return () => { up = false; };
  }, [scope.key, on]);
  return asked;
}
