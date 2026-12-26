// Taking one thing back from one app, and putting it back, for every page that lists what apps can reach (Settings › Apps and the map in
// PrivacyTouch.tsx). A revoke Mini can restore is kept for 10 minutes in the window's put-backs (touchPutBack.ts); the app's open views
// hear it at once (frame/touchTold.ts); when and whether it heard is noted (touchTaken.ts). Nothing here grants.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Grant } from "@mini/types";
import { tellAccess, withTold } from "../../frame/touchTold";
import { ALLOW_AGAIN } from "./CapabilityMap";
import type { useAction } from "./hooks";
import { TOUCH_UNDO_MS, revokeFromMap, tileName, type Holder, type MapRevoke, type RevokeApi } from "./touchMap";
import { keepPutBack, putBack, putBacksFor, type PutBack } from "./touchPutBack";
import { noteTaken } from "./touchTaken";

export type Notify = (text: string, o?: { action?: string; onAction?: () => void; ttl?: number }) => void;

/**
 * A revoke a moment ago, shown in the list. One Mini can put back comes from the window's put-backs and lasts 10 minutes
 * (`until`), with its Undo; one it can't stays here for 10 seconds with a note.
 */
export interface Recent { appId: string; name: string; cap: string; r: MapRevoke; undoing?: boolean; until?: number }

const recentOf = (p: PutBack): Recent => ({ appId: p.appId, name: p.appName, cap: p.cap, r: p.r, undoing: p.undoing, until: p.until });

export function useTouchRevoke({ client, notify, act, grants, reload }: {
  client: RevokeApi; notify: Notify; act: ReturnType<typeof useAction>;
  /** The grants as the page last read them. */
  grants: readonly Grant[] | undefined;
  reload: () => unknown;
}) {
  const [recent, setRecent] = useState<Recent[]>([]);
  // The grants as last read, for a put-back pressed from the toast after the page redrew.
  const live = useRef(grants);
  live.current = grants;
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);

  const drop = (r: MapRevoke) => setRecent((cur) => cur.filter((x) => x.r !== r));
  // Put back exactly what one press took, from a row here, the toast or the app's own page: once, whichever is first.
  // Held again by a newer yes of that app, nothing is restored (putBack reads the app's own grants as this page has them).
  const undo = async (x: Pick<Recent, "appId" | "name" | "r">) => {
    act.setError(undefined);
    const own = (live.current ?? []).filter((g) => g.appId === x.appId);
    const out = await putBack(client, { appName: x.name, r: x.r }, own);
    if (!out) return;
    if ("said" in out) {
      // Round sixty-nine: the app's open views hear that it can reach the area again (frame/touchTold.ts).
      const tell = out.back ? tellAccess(x.appId, [], [out.back]) : undefined;
      notify(withTold(out.said, x.name, tell ? await tell : false));
    } else act.setError(out.error);
    void reload();
  };
  const revoke = async (id: string, h: Holder) => {
    const r = await act.run(() => revokeFromMap(client, h.grants, id));
    // A revoke that failed may still have taken something; show what the host holds now, not what it held before.
    if (!r) { void reload(); return; }
    const x: Recent = { appId: h.appId, name: h.name, cap: id, r };
    setRecent((cur) => cur.filter((y) => !(y.appId === h.appId && y.cap === id)));
    const said = `${h.name} can no longer reach ${tileName(id)}`;
    // Round sixty-nine: that app's open views are told at once (frame/touchTold.ts); the toast, once they answered, says so.
    const tell = tellAccess(h.appId, [id]);
    // Round one hundred: the app's own map keeps a record of when it was taken back and whether it heard (touchTaken.ts).
    noteTaken({ appId: h.appId, appName: h.name, r }, tell);
    if (r.undoable) {
      // Kept for 10 minutes in the window's put-backs, here and on the app's own Library page; the toast's Undo is 10 seconds.
      keepPutBack({ appId: h.appId, appName: h.name, r });
      notify(withTold(said, h.name, tell ? await tell : false), { action: "Undo", onAction: () => { void undo(x); }, ttl: TOUCH_UNDO_MS });
    } else {
      setRecent((cur) => [...cur, x]);
      const t = setTimeout(() => { timers.current.delete(t); drop(r); }, TOUCH_UNDO_MS);
      timers.current.add(t);
      notify(withTold(`${said}. ${ALLOW_AGAIN}.`, h.name, tell ? await tell : false));
    }
    void reload();
  };

  // Revokes that can still be put back, from here or from an app's own page, in this context (touchPutBack.ts).
  const kept = grants ? putBacksFor(undefined, grants).map(recentOf) : [];
  const shown = [...recent.filter((x) => !kept.some((k) => k.appId === x.appId && k.cap === x.cap)), ...kept];
  return { kept, shown, revoke, undo };
}
