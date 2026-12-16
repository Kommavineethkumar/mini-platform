// Creative: live sessions for a workspace or project. One screen lists them, the other is a session.
//
// A session is opened from the list, or by another app handing over `{ session, title, kind, starts, ends }`
// (Schedule's "Join in Mini"). A session someone was sent to is added to the list, so it can be found again.
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useCollabRoom } from "@mini/kit";
import { Home } from "./Home";
import { parseParams, sameSession, SESSIONS_ROOM, validSession, type Opening, type SessionInfo } from "./model";
import { ME, SessionScope, useRoom } from "./rooms";
import { Session } from "./Session";
import { slideOut } from "./slide";

/** `from`: "home" when the person opened it from the list, so the screen slides in; a handover just appears. */
/** `via`: "form" when it was started from the list's title field, so coming back returns the keyboard there. */
type ScopedOpening = { opening: Opening; scope: string; from?: "home"; via?: "form" };

export function App() {
  const [open, setOpen] = useState<ScopedOpening | null>(null);
  /** A session another app sent the person to, until the list knows it. */
  const [sent, setSent] = useState<ScopedOpening | null>(null);
  const [refused, setRefused] = useState(false);
  /** The session the person last came back from, so the list brings its row into view. */
  const [back, setBack] = useState<{ session: string; to?: "title" }>();
  const [now, setNow] = useState(() => Date.now());
  const index = useRoom<SessionInfo>(SESSIONS_ROOM, validSession);
  const list = useCollabRoom<SessionInfo, unknown>(index.room);

  useEffect(() => {
    const collab = mini.collab;
    const offScope = collab?.onScope(({ key }) => {
      setOpen(current => current?.scope === key ? current : null);
      setSent(current => current?.scope === key ? current : null);
      setRefused(false);
    });
    const offParams = mini.onViewParams((params) => {
      const opening = parseParams(params);
      if (opening && collab) {
        const next = { opening, scope: collab.scope().key };
        setOpen(next); setSent(next); setRefused(false);
      } else if (typeof params === "object" && params !== null && "session" in params) setRefused(true);
    });
    return () => { offScope?.(); offParams(); };
  }, []);

  // The list sorts by what is on now, so it needs the time; a minute is fine for that.
  useEffect(() => {
    if (open) return;
    // Active means the shell shows this frame and the document is visible; a parked frame keeps no timer.
    return mini.activeInterval(() => setNow(Date.now()), 60_000, { immediate: true, resume: "always" });
  }, [open]);

  useEffect(() => {
    if (!open) try { mini.ui.setTitle("Creative"); } catch { /* a host without titles */ }
  }, [open]);

  useEffect(() => {
    const room = index.room;
    if (!sent || !room || list.status === "loading" || room.scope.key !== sent.scope || mini.collab.scope().key !== sent.scope) return;
    setSent(null);
    const have = room.get(sent.opening.session)?.value;
    if (list.readOnly || sameSession(have, sent.opening)) return;
    const { session, ...rest } = sent.opening;
    // Listing the session is a convenience: when it cannot be written the session itself still opens, so say nothing.
    room.update(session, { ...rest, by: have?.by ?? room.scope.self ?? ME, at: have?.at ?? Date.now() }).catch(() => undefined);
  }, [sent, index.room, list.status, list.readOnly]);

  // The title the list holds now, so a rename shows on the session screen as soon as it is written.
  const listed = open ? list.entries.find((e) => e.id === open.opening.session)?.value : undefined;
  const title = listed?.title ?? open?.opening.title;
  const opening = useMemo(() => open && title !== undefined ? { ...open.opening, title } : null, [open, title]);
  const canRename = !!open && !!index.room && !list.readOnly && list.status !== "loading" && index.room.scope.key === open.scope;
  const rename = useCallback(async (next: string, base: string) => {
    const room = index.room;
    if (!room || !open || room.scope.key !== open.scope || mini.collab.scope().key !== open.scope) throw new Error("This session is not in the list of this workspace any more.");
    const { session, ...rest } = open.opening;
    const have = room.get(session)?.value;
    // Against the title the edit started from, as a card edit is: a rename someone else made meanwhile is not overwritten.
    if (have) return room.patch(session, { title: next }, { ...have, title: base });
    return room.update(session, { ...rest, title: next, by: room.scope.self ?? ME, at: Date.now() });
  }, [index.room, open]);

  if (open && opening) return <SessionScope.Provider value={open.scope}>
    <Session key={open.opening.session} opening={opening} enter={open.from === "home"} rename={canRename ? rename : undefined}
      onBack={() => { slideOut(document.querySelector("main.creative-app.session")); setBack({ session: open.opening.session, to: open.via === "form" ? "title" : undefined }); setOpen(null); }} />
  </SessionScope.Provider>;
  return (
    <Home room={index.room} state={list} error={index.error} now={now} refused={refused} back={back?.session} backTo={back?.to} onOpen={(opening, via) => {
      const scope = index.room?.scope.key;
      if (scope && scope === mini.collab.scope().key) setOpen({ opening, scope, from: "home", via });
    }} />
  );
}
