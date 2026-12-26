// Invite people to a session (Labs, invite.ts): the header's Invite button, the sheet it opens, and the "Show to the room"
// card for a shared screen. The QR code draws itself as Mini draws things: round dots that ripple out from the middle,
// with the three corner eyes landing last, so the code reads as a door opening rather than a barcode printing.
import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, Dialog, encodeQr, Icon, Portal, useFocusScope, type QrCode } from "@mini/kit";
import { HOW_TO_OPEN, inEye, inviteLab, inviteLink, inviteMessage, invitePlaceOf, rippleAt, whoCanJoin, type InviteScope } from "./invite";
import { copyText } from "./rooms";
import { KNOCK_COURTESY, KNOCK_FIRST, KNOCK_FIRST_SUB } from "./door";
import { KIND_ICON, KIND_LABEL, type Kind } from "./model";
import "./invite.css";

/** Creative's `labsInvite` setting, followed live; off when Creative is not hosted. */
export function useInviteLab(): boolean {
  const [on, setOn] = useState(() => { try { return inviteLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(inviteLab(s))); } catch { return undefined; } }, []);
  return on;
}

const contextNow = (): unknown => { try { return mini.context; } catch { return null; /* not hosted yet */ } };

/** The QR code as dots. Null when the text cannot be a QR code here (it then is not drawn: the link is still there). */
function codeOf(text: string): QrCode | null {
  try { return encodeQr(text); } catch { return null; }
}

const BORDER = 3;

/** One finder eye: a round-cornered ring with a round-cornered pupil, drawn whole at its corner. */
function Eye({ x, y }: { x: number; y: number }) {
  return (
    <g class="qr-eye" style={{ "--f": 1 } as JSX.CSSProperties}>
      <rect x={x + 0.5} y={y + 0.5} width={6} height={6} rx={1.8} class="qr-ring" />
      <rect x={x + 2} y={y + 2} width={3} height={3} rx={0.9} class="qr-ink" />
    </g>
  );
}

/** The drawn code. `label` names it for a screen reader (the link is beside it in words). */
export function InviteQr({ code, label, size }: { code: QrCode; label: string; size: "sheet" | "room" }) {
  const n = code.size, dim = n + BORDER * 2;
  const dots = useMemo(() => {
    const out: JSX.Element[] = [];
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!code.modules[y]?.[x] || inEye(x, y, n)) continue;
        out.push(<rect key={`${x}.${y}`} x={x + BORDER + 0.08} y={y + BORDER + 0.08} width={0.84} height={0.84} rx={0.36} class="qr-ink qr-dot" style={{ "--f": rippleAt(x, y, n) } as JSX.CSSProperties} />);
      }
    }
    return out;
  }, [code, n]);
  return (
    <svg class={`invite-qr ${size}`} viewBox={`0 0 ${dim} ${dim}`} role="img" aria-label={label} data-version={code.version}>
      <rect width={dim} height={dim} rx={2.4} class="qr-paper" />
      {dots}
      <Eye x={BORDER} y={BORDER} />
      <Eye x={BORDER + n - 7} y={BORDER} />
      <Eye x={BORDER} y={BORDER + n - 7} />
    </svg>
  );
}

/** The header's Invite button: shown only with the lab on and a shared room. */
export function InviteButton({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  return <Button kind="ghost" size="sm" icon="plus" class="invite-button" haspopup="dialog" expanded={open} onClick={onOpen}><span class="invite-words">Invite</span></Button>;
}

type Copied = "link" | "message" | null;

/**
 * The invite: a QR code, the link with Copy, a message to paste into a chat, who can join, and "Show to the room". A
 * session on this device only says so and offers nothing to copy, because nobody else could open it.
 */
export function InviteSheet({ session, title, kind, scope, here, door, onClose }: {
  session: string; title: string; kind: Kind; scope: InviteScope; here: number;
  /** Knock first (door.ts): whether my door is closed, and how to change it. Absent: no live session to carry it. */
  door?: { closed: boolean; onChange: (closed: boolean) => void };
  onClose: () => void;
}) {
  const who = whoCanJoin(scope);
  const link = useMemo(() => (who.can ? inviteLink(session, invitePlaceOf(contextNow())) : null), [who.can, session]);
  const code = useMemo(() => (link ? codeOf(link) : null), [link]);
  const [copied, setCopied] = useState<Copied>(null);
  const [room, setRoom] = useState(false);
  const alive = useRef(true);
  const copyTurn = useRef(0);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(null), 1800);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async (what: Exclude<Copied, null>) => {
    if (!link) return;
    const turn = ++copyTurn.current;
    const ok = await copyText(what === "link" ? link : inviteMessage(title, link), () => alive.current && copyTurn.current === turn);
    if (ok) setCopied(what);
  };

  if (room && link && code) return <RoomCard code={code} link={link} title={title} kind={kind} here={here} onClose={() => setRoom(false)} />;

  return (
    <Dialog title="Invite people" sub={title} width={420} onClose={onClose} class="invite-sheet">
      {link ? (
        <div class="invite-body">
          {code && <div class="invite-qr-wrap"><InviteQr code={code} label={`QR code for the invite to ${title}`} size="sheet" /></div>}
          <p class="invite-who"><Icon name="users" size={14} />{who.line}</p>
          <div class="invite-link">
            <code class="invite-link-text" title={link}>{link}</code>
            <Button kind="primary" size="sm" icon={copied === "link" ? "check" : "link"} onClick={() => { void copy("link"); }}>{copied === "link" ? "Copied" : "Copy link"}</Button>
          </div>
          <p class="invite-how muted">{HOW_TO_OPEN}</p>
          <div class="invite-more">
            <Button kind="ghost" size="sm" icon={copied === "message" ? "check" : "copy"} onClick={() => { void copy("message"); }}>{copied === "message" ? "Copied" : "Copy invite message"}</Button>
            {code && <Button kind="ghost" size="sm" icon="qr" onClick={() => setRoom(true)}>Show to the room</Button>}
          </div>
          {door && (
            <div class="invite-door">
              <Checkbox checked={door.closed} onChange={door.onChange} label={KNOCK_FIRST} sub={door.closed ? KNOCK_COURTESY : KNOCK_FIRST_SUB} />
            </div>
          )}
          <span class="sr-only" role="status">{copied === "link" ? "Link copied" : copied === "message" ? "Invite message copied" : ""}</span>
        </div>
      ) : (
        <div class="invite-body">
          <p class="invite-who"><Icon name="lock" size={14} />{who.line}</p>
        </div>
      )}
    </Dialog>
  );
}

/**
 * The invite for a shared screen: the whole window, a big code, the session's name and kind, and how many are here
 * already. Escape or Done closes it, back to the sheet.
 */
function RoomCard({ code, link, title, kind, here, onClose }: { code: QrCode; link: string; title: string; kind: Kind; here: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusScope(ref, { onEscape: onClose, trap: true });
  return (
    <Portal>
      <div ref={ref} class="invite-room" role="dialog" aria-modal="true" aria-label={`Invite to ${title}`} tabIndex={-1}>
        <div class={`invite-room-card ${kind}`}>
          <p class="invite-room-kind"><Icon name={KIND_ICON[kind]} size={16} />{KIND_LABEL[kind]}</p>
          <h2 class="invite-room-title">{title}</h2>
          <InviteQr code={code} label={`QR code for the invite to ${title}`} size="room" />
          <p class="invite-room-here">{here <= 1 ? "Come on in" : `${here} people are here. Come on in`}</p>
          <code class="invite-room-link">{link}</code>
          <Button kind="ghost" onClick={onClose}>Done</Button>
        </div>
      </div>
    </Portal>
  );
}
