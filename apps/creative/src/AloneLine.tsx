// The first minutes of a session you host in a shared workspace or project, while nobody else has come: one quiet line under the
// live bar with one press that copies an invite to paste into a chat. It goes when somebody comes, and does not return when they
// leave. With the Invite lab on, the header's Invite button is the way in and this line is not drawn.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, useLiveSession } from "@mini/kit";
import { type LiveSession, type LiveSnapshot, mini } from "@mini/sdk";
import { inviteLink, inviteMessage, invitePlaceOf } from "./invite";
import { copyText } from "./rooms";
import "./invite.css";

/** How long after the start being alone is still the beginning. */
export const ALONE_MS = 10 * 60_000;
export const ALONE = "Only you are here so far.";
export const COPY_INVITE = "Copy invite";
export const INVITE_COPIED = "Invite copied. Paste it into a chat or a mail.";
export const INVITE_NOT_COPIED = "Could not copy. Select the link instead:";

/** Whether to offer it: the session runs, this person hosts, nobody else is here, and it has only just begun. */
export const aloneNow = (snap: Pick<LiveSnapshot, "phase" | "canControl" | "people" | "state"> | null, now: number): boolean =>
  snap?.phase === "live" && snap.canControl && snap.people.every((p) => p.me) && now - (snap.state?.startedAt ?? 0) < ALONE_MS;

const contextNow = (): unknown => { try { return mini.context; } catch { return null; /* not hosted yet */ } };

export function AloneLine({ live, session, title }: { live: LiveSession; session: string; title: string }) {
  const snap = useLiveSession(live) as LiveSnapshot | null;
  const [said, setSaid] = useState<"" | "copied" | "failed">("");
  const [closed, setClosed] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const come = snap?.phase === "live" && snap.people.some((p) => !p.me);
  useEffect(() => { if (come) setClosed(true); }, [come]);
  if (closed || !aloneNow(snap, Date.now())) return null;
  const link = inviteLink(session, invitePlaceOf(contextNow()));
  if (!link) return null;
  const copy = async () => {
    const ok = await copyText(inviteMessage(title, link), () => alive.current);
    if (alive.current) setSaid(ok ? "copied" : "failed");
  };
  return (
    <section class="alone-line" aria-label="Invite people">
      <p role="status">{said === "copied" ? INVITE_COPIED : said === "failed" ? INVITE_NOT_COPIED : ALONE}{said === "failed" && <> <code class="alone-link">{link}</code></>}</p>
      <Button size="sm" icon={said === "copied" ? "check" : "copy"} onClick={() => { void copy(); }}>{said === "copied" ? "Copy again" : COPY_INVITE}</Button>
      <IconButton icon="x" size={14} label="Hide this line" onClick={() => setClosed(true)} />
    </section>
  );
}
