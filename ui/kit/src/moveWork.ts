// "Move or copy to another workspace…" (docs/design/move-work.md), the app's side: whether the row is worth showing, and its words.
// Mini's own window asks where a thing goes and says what comes along, so an app only names the thing (`mini.places.move`).
import { useEffect, useState } from "preact/hooks";

/** What this needs of an app's `mini`. The kit never imports @mini/sdk. */
export interface MoveHost { readonly places?: { canMove?(): Promise<boolean> } | undefined }

export const MOVE_WORK_LABEL = "Move or copy to another workspace…";

/**
 * Whether there is another workspace to take a thing to, and this person may take it out of this one. False until Mini has said so, and
 * asked again when the person comes back to the app: a workspace may have been made since. `place`: asked anew when it changes.
 */
export function useCanMoveWork(host: MoveHost, place: string | undefined): boolean {
  const [can, setCan] = useState(false);
  useEffect(() => {
    let on = true;
    setCan(false);
    const ask = () => { if (!document.hidden) void Promise.resolve(host.places?.canMove?.()).then((yes) => { if (on) setCan(yes === true); }, () => {}); };
    ask();
    window.addEventListener("focus", ask);
    document.addEventListener("visibilitychange", ask);
    return () => { on = false; window.removeEventListener("focus", ask); document.removeEventListener("visibilitychange", ask); };
  }, [host, place]);
  return can;
}
