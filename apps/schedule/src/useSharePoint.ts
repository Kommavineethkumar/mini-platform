// The shared list of a team event, for a line that comes from beside it (sharePoint.ts): the open screen answers the two actions,
// and the event's own "Open with Asha" writes the same way.
import { useEffect, useMemo, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { writeProblem, type TalkRoomView } from "./TalkView";
import { POINT_NOT_SHARED, addPoint, bindSharer, takePoint, type PointAdded, type PointDeps, type PointTaken } from "./sharePoint";

const NOT_LOADED = "What to talk about could not be loaded, so nothing was changed. Open Schedule and try again.";

export interface SharePoint { add: (input: unknown) => Promise<PointAdded>; undo: (input: unknown) => Promise<PointTaken> }

/** `open`: the schedule is there, whether or not it has a shared list. */
export function useSharePoint(talk: TalkRoomView, open: boolean): SharePoint {
  const now = useRef({ talk, open }); now.current = { talk, open };
  const share = useMemo(() => {
    const deps = (): PointDeps => ({ at: () => now.current.talk.kept.at() as ReturnType<PointDeps["at"]>, now: Date.now(), newKey: () => crypto.randomUUID(), problem: writeProblem });
    return { add: (input: unknown) => addPoint(input, deps()), undo: (input: unknown) => takePoint(input, deps()) };
  }, []);
  useEffect(() => {
    /** Null while something is still being read, and why not when it never will be. */
    const ready = (): string | true | null => {
      const { talk: t, open: o } = now.current;
      return !o || t.state === "opening" ? null : t.state === "ready" ? true : t.state === "failed" ? NOT_LOADED : POINT_NOT_SHARED;
    };
    const when = <A,>(run: () => Promise<A>, no: (message: string) => A): Promise<A> | null => { const r = ready(); return r === null ? null : r === true ? run() : Promise.resolve(no(r)); };
    bindSharer({
      add: (input) => when(() => share.add(input), (message) => ({ added: false, message })),
      undo: (input) => when(() => share.undo(input), (message) => ({ removed: false, message })),
      workspace: () => mini.context?.workspace,
    });
    return () => bindSharer(null);
  }, [share]);
  return share;
}
