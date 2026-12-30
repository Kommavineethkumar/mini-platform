// Follow the host (Labs, lead.ts): the host's two controls (follow me, bring everyone here), the follower's chip, and the
// soft ring in the host's colour that shows the room where the host is on the board.
import type { JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, motionLevel, peerHue, useLiveSession } from "@mini/kit";
import { mini, type LiveSession } from "@mini/sdk";
import { roomNow } from "./roomClock";
import { calledText, calling, followsHost, followText, freshCall, leadLab, leadSaid, leading, shortName, type Lead } from "./lead";
import type { Person } from "./model";
import "./SessionLead.css";

/** Creative's `labsFollowHost` setting, followed live; off when Creative is not hosted. */
export function useFollowHostLab(): boolean {
  const [on, setOn] = useState(() => { try { return leadLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(leadLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** The host as the live layer sees them now: who, their colour, and the card they are on. */
function hostOf(snap: ReturnType<typeof useLiveSession>) {
  if (snap?.phase !== "live") return null;
  const host = snap.people.find((p) => p.host) ?? null;
  const id = snap.state?.host?.id ?? host?.id ?? null;
  if (!id) return null;
  return { id, name: host?.name ?? snap.state?.host?.name ?? "The host", hue: host?.hue ?? null, focus: host?.focus ?? null, here: !!host };
}

/** A line said once in a live region: emptied first, so the same words said again are heard again. */
function useSay(): [string, (text: string) => void] {
  const [said, setSaid] = useState("");
  const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(t.current), []);
  return [said, (text: string) => {
    clearTimeout(t.current);
    setSaid("");
    t.current = setTimeout(() => setSaid(text), 0);
  }];
}

export interface LeadControlsProps {
  live: LiveSession;
  lead: Lead | null;
  me: Person;
  /** Write the lead into the session's room (Session keeps the failure line). */
  write: (lead: Lead) => void;
  /** The board, whose own presses and scrolls mean the follower is looking around on their own. */
  board: RefObject<HTMLElement>;
  /** Bring a card into sight: its lane first on a narrow window, then the card itself. */
  showCard: (id: string) => void;
  /** A card's words, for what the room hears. */
  cardText: (id: string) => string | undefined;
}

/**
 * The host's controls and the follower's chip, under the live bar. The host turns following on and off and can bring
 * everyone to the card they are on; someone following sees whose lead they are on and can look around on their own.
 * Drawn only while the live session runs.
 */
export function LeadControls({ live, lead, me, write, board, showCard, cardText }: LeadControlsProps): JSX.Element | null {
  const snap = useLiveSession(live);
  const host = hostOf(snap);
  const hosting = !!snap?.canControl;
  const following = !hosting && followsHost(lead, host?.id);
  const [paused, setPaused] = useState(false);
  const [said, say] = useSay();
  const myFocus = snap?.people.find((p) => p.me)?.focus ?? null;

  // Following starts afresh each time the host starts leading.
  const wasFollowing = useRef<boolean | null>(null);
  useEffect(() => {
    const before = wasFollowing.current;
    wasFollowing.current = following;
    if (before === following) return;
    if (following) setPaused(false);
    // Opening the board on a lead that is already on is not news; the chip says it.
    if (before !== null && host && !hosting && lead && lead.by.id === host.id) say(leadSaid(host.name, following));
  }, [following]);

  // The board glides to wherever the host is, while this person follows.
  const focus = following && !paused ? host?.focus ?? null : null;
  useEffect(() => { if (focus) showCard(focus); }, [focus]);

  // A press, a scroll or a key on the board itself is this person looking around: the lead lets them go.
  useEffect(() => {
    const el = board.current;
    if (!el || !following || paused) return;
    const go = () => setPaused(true);
    const opts = { capture: true, passive: true } as const;
    for (const type of ["pointerdown", "wheel", "touchmove", "keydown"] as const) el.addEventListener(type, go, opts);
    return () => { for (const type of ["pointerdown", "wheel", "touchmove", "keydown"] as const) el.removeEventListener(type, go, opts); };
  }, [board, following, paused]);

  // A call to come over reaches everyone who is not hosting, whether they follow or look around, and is said once.
  const seen = useRef<number | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = lead?.call ?? 0;
    if (before === null || hosting || !host || !lead?.card) return;
    if (!freshCall(lead, before, host.id, roomNow())) return;
    setPaused(false);
    showCard(lead.card);
    say(calledText(host.name, cardText(lead.card)));
  }, [lead?.call]);

  if (snap?.phase !== "live" || !host) return null;
  const status = <span class="sr-only" role="status">{said}</span>;

  if (hosting) {
    const on = followsHost(lead, me.id);
    const toggle = () => write(leading(lead, !on, me, roomNow()));
    const bring = () => { if (myFocus) write(calling(lead, myFocus, me, roomNow())); };
    return (
      <div class={`lead-row host${on ? " on" : ""}`}>
        <Button size="sm" kind="ghost" icon="cursor" pressed={on} onClick={toggle}
          title={on ? "Everyone's board follows the card you are on. Press to let them look around." : "Have everyone's board follow the card you are on"}>
          Follow me
        </Button>
        {on && <span class="lead-note">Everyone follows you</span>}
        <Button size="sm" kind="ghost" icon="users" onClick={bring} disabled={!myFocus}
          title={myFocus ? "Bring everyone to the card you are on, even people looking around" : "Choose a card first, then bring everyone to it"}>
          Bring everyone here
        </Button>
        {status}
      </div>
    );
  }

  if (!following) return status;
  const name = shortName(host.name);
  return (
    <div class={`lead-row follower${paused ? " paused" : ""}`} data-peer-hue={host.hue === null ? undefined : peerHue(host.hue)}>
      <span class="lead-dot" aria-hidden="true" />
      <span class="lead-who">{followText(host.name, paused)}</span>
      {!host.here && <span class="lead-note">away for now</span>}
      {paused
        ? <Button size="sm" kind="ghost" onClick={() => { setPaused(false); if (host.focus) showCard(host.focus); }} title={`Go back to where ${name} is`}>Follow again</Button>
        : <Button size="sm" kind="ghost" onClick={() => setPaused(true)} title={`Stop following ${name} and look around on your own`}>Look around</Button>}
      {status}
    </div>
  );
}

interface Box { x: number; y: number; w: number; h: number; shown: boolean }

/** Where a card is in the board's own coordinates, and whether it can be seen in its lane's list. */
function boxOf(host: HTMLElement, id: string): Box | null {
  const card = host.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
  if (!card) return null;
  const r = card.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return null;
  const b = host.getBoundingClientRect();
  const list = card.closest("ul")?.getBoundingClientRect();
  const shown = !list || (r.bottom > list.top + 4 && r.top < list.bottom - 4);
  return { x: r.left - b.left, y: r.top - b.top, w: r.width, h: r.height, shown };
}

const GLIDE_MS = 520;
const RIPPLE_MS = 1600;

/**
 * The host's place on the board, for everyone else while the room follows them: a soft ring in the host's colour round
 * the card they are on, with their name, that glides from card to card as they move. A call to come over sends a ripple
 * out from it. Drawn inside the lanes, above the cards; it never takes a press.
 */
export function LeadMark({ live, lead, host: board }: { live: LiveSession; lead: Lead | null; host: RefObject<HTMLElement> }): JSX.Element | null {
  const snap = useLiveSession(live);
  const host = hostOf(snap);
  const shown = !!host && !snap?.canControl && followsHost(lead, host.id);
  const target = shown ? host?.focus ?? null : null;
  const [box, setBox] = useState<Box | null>(null);
  const [gliding, setGliding] = useState(false);

  // The ring keeps to its card as the board scrolls and changes; it glides only when the host moves to another card.
  const lastTarget = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = board.current;
    if (!target || !el) { setBox(null); lastTarget.current = target; return; }
    if (lastTarget.current !== null && lastTarget.current !== target && motionLevel() === "full") {
      setGliding(true);
      const t = setTimeout(() => setGliding(false), GLIDE_MS);
      lastTarget.current = target;
      return () => clearTimeout(t);
    }
    lastTarget.current = target;
    return undefined;
  }, [target]);
  useEffect(() => {
    const el = board.current;
    if (!target || !el) return;
    let frame = 0;
    const same = (a: Box | null, b: Box | null) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.shown === b.shown);
    const tick = () => {
      const next = boxOf(el, target);
      setBox((was) => (same(was, next) ? was : next));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [board, target]);

  // The ripple of a call to come over: a new one plays it again; one made before the board opened does not.
  const seen = useRef<number | null>(null);
  const [ripple, setRipple] = useState<{ card: string; n: number } | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = lead?.call ?? 0;
    if (before === null || !host || snap?.canControl || !lead?.card) return;
    if (!freshCall(lead, before, host.id, roomNow())) return;
    setRipple({ card: lead.card, n: lead.call });
    // With less motion there is no ripple to end, so it goes after a moment either way.
    const t = setTimeout(() => setRipple(null), RIPPLE_MS);
    return () => clearTimeout(t);
  }, [lead?.call]);
  const rippleBox = ripple && board.current ? (ripple.card === target ? box : boxOf(board.current, ripple.card)) : null;

  if (!host || (!box && !rippleBox)) return null;
  const name = shortName(host.name);
  const hue = host.hue === null ? undefined : peerHue(host.hue);
  const at = (b: Box) => ({ transform: `translate(${b.x}px, ${b.y}px)`, width: `${b.w}px`, height: `${b.h}px` }) as JSX.CSSProperties;
  return (
    <div class="lead-layer" aria-hidden="true">
      {box && (
        <span class={`lead-mark${gliding ? " gliding" : ""}${box.shown ? "" : " out"}`} data-peer-hue={hue} style={at(box)} aria-hidden="true">
          <span class="lead-tag">{name}</span>
        </span>
      )}
      {ripple && rippleBox && (
        <span key={ripple.n} class="lead-ripple" data-peer-hue={hue} style={at(rippleBox)} aria-hidden="true" onAnimationEnd={() => setRipple(null)} />
      )}
    </div>
  );
}
