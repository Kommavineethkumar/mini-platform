// Creative: live sessions for a workspace or project. One screen lists them, the other is a session.
//
// A session is opened from the list, or by another app handing over `{ session, title, kind, starts, ends }`
// (Schedule's "Join in Mini"). A session someone was sent to is added to the list, so it can be found again.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Banner, useCollabRoom } from "@mini/kit";
import { Home } from "./Home";
import { parseParams, sameSession, SESSIONS_ROOM, validSession, type Opening, type SessionInfo } from "./model";
import { ME, useRoom } from "./rooms";
import { Session } from "./Session";

export function App() {
  const [open, setOpen] = useState<Opening | null>(null);
  /** A session another app sent the person to, until the list knows it. */
  const [sent, setSent] = useState<Opening | null>(null);
  const [refused, setRefused] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const index = useRoom<SessionInfo>(SESSIONS_ROOM, validSession);
  const list = useCollabRoom<SessionInfo, unknown>(index.room);

  useEffect(() => mini.onViewParams((params) => {
    const o = parseParams(params);
    if (o) { setOpen(o); setSent(o); setRefused(false); }
    else if (typeof params === "object" && params !== null && "session" in params) setRefused(true);
  }), []);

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
    if (!sent || !room || list.status === "loading") return;
    setSent(null);
    const have = room.get(sent.session)?.value;
    if (list.readOnly || sameSession(have, sent)) return;
    const { session, ...rest } = sent;
    // Listing the session is a convenience: when it cannot be written the session itself still opens, so say nothing.
    room.update(session, { ...rest, by: have?.by ?? room.scope.self ?? ME, at: have?.at ?? Date.now() }).catch(() => undefined);
  }, [sent, index.room, list.status, list.readOnly]);

  if (open) return <Session key={open.session} opening={open} onBack={() => setOpen(null)} />;
  return (
    <>
      {refused && <Banner class="creative-notice" tone="danger" role="alert">The session you were sent to could not be opened: its link is not one Creative understands.</Banner>}
      <Home room={index.room} state={list} error={index.error} now={now} onOpen={setOpen} />
    </>
  );
}
