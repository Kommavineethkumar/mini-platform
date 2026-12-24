// A shared file as one of the team's shared items (docs/design/collaboration-framework.md, "Shared items"): Mini shows who else has
// it open, its discussion and "Hand to a teammate". Only a file that is on the shared list and on screen is named, by the id of its
// share and the name teammates already see. A file on the person's own disk is never named here.
import { mini, type MiniShared, type SharedInfo } from "@mini/sdk";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import { scopeNow, watchScope } from "./rooms";
import type { SharedFile } from "./shelf";

/** Missing in an older Mini. */
export const sharedApi = (): MiniShared | undefined => (mini as { shared?: MiniShared }).shared;

/** Mini answers at once where it has discussions. Until then no comment box shows that would go away again. */
export const ANSWER_MS = 600;
const NONE: SharedInfo = { available: false, comments: 0, unread: 0, resolved: false };

export interface Gather {
  /** Whether Mini has a discussion for this file. "asking" for the moment before it said so. */
  talk: "asking" | "yes" | "no";
  info: SharedInfo;
  discuss: () => void;
}

/** Name `file` to Mini for as long as it is on screen in the team `scopeKey`. */
export function useGather(file: SharedFile, scopeKey: string): Gather {
  const [info, setInfo] = useState(NONE);
  const [waiting, setWaiting] = useState(() => !!sharedApi());
  useLayoutEffect(() => { sharedApi()?.show(scopeNow()?.key === scopeKey ? { key: file.id, title: file.name } : null); }, [file.id, file.name, scopeKey]);
  useLayoutEffect(() => {
    const none = () => sharedApi()?.show(null);
    // At once with the switch, not with the next paint: the name of one team's file is not for the next team.
    const off = watchScope((next) => { if (next.key !== scopeKey) none(); });
    return () => { off?.(); none(); };
  }, [file.id, scopeKey]);
  useEffect(() => {
    const off = sharedApi()?.onInfo(setInfo), timer = setTimeout(() => setWaiting(false), ANSWER_MS);
    return () => { off?.(); clearTimeout(timer); };
  }, [file.id]);
  return { talk: info.available ? "yes" : waiting ? "asking" : "no", info, discuss: () => sharedApi()?.discuss() };
}
