// Phone as a remote hand (labs.remotehand; docs/design/mini-vision/mobile.html#remote-hand): the phone's Hand tab, a trackpad for
// the person's own Mini session on the paired Mac. Drag to move their second cursor there (drawn in their colour, labelled with
// this phone), tap to click; or focus the pad: the arrow keys move (Shift further), Enter or Space clicks. The Mac decides what a
// click may press and refuses every approval but Don't allow, and anything that sends, pays, deletes, allows, grants, signs or
// submits; its answer shows here ("“Allow once” needs your hand on the Mac."). Unpair stops it at once. The pure part is
// ../remotehand.ts; it goes over the existing Remote link only (`handCommand`).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { RemoteCommandResult } from "../protocol";
import {
  MOVE_MS, START, dragBy, isTap, lastLine, newPadId, padKey, phoneLabel,
  type HandDigest, type HandKind, type HandWire, type PadPoint,
} from "../remotehand";

export interface HandProps {
  send(params: HandWire): Promise<RemoteCommandResult>;
  /** The Mac's answer (its Remote state); null while the lab is off there. */
  digest: HandDigest | null;
  /** The link to the Mac is up now. */
  online: boolean;
  /** This phone's name, as the pairing gives it ("Android Chrome"). */
  device: string;
  /** Unpair this phone (the Remote's own sign-out). */
  onUnpair?(): void;
  haptic?(): void;
  now?: () => number;
}

interface Touch { id: number; x: number; y: number; at: number; moved: number }

export function Hand({ send, digest, online, device, onUnpair, haptic, now = Date.now }: HandProps) {
  const pad = useMemo(() => newPadId(), []);
  const label = phoneLabel(device);
  const [pos, setPos] = useState<PadPoint>(START);
  const [clickSeq, setClickSeq] = useState(-1);
  const at = useRef<PadPoint>(START);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touch = useRef<Touch | null>(null);
  const live = useRef({ online, send, pad, label });
  live.current = { online, send, pad, label };
  const paused = digest?.paused ?? "";
  const usable = online && !paused;

  const post = (kind: HandKind): number | null => {
    const l = live.current;
    if (!l.online) return null;
    const w: HandWire = { hand: 1, kind, pad: l.pad, seq: ++seq.current, x: at.current.x, y: at.current.y, phone: l.label };
    void l.send(w).catch(() => { /* the link drops it; the next move goes again */ });
    return w.seq;
  };
  const moveTo = (p: PadPoint) => {
    at.current = p;
    setPos(p);
    if (timer.current) return;
    timer.current = setTimeout(() => { timer.current = null; post("move"); }, MOVE_MS);
  };
  const click = () => {
    if (!usable) return;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    haptic?.();
    const s = post("click");
    if (s !== null) setClickSeq(s);
  };
  // The cursor appears on the Mac when the pad opens and goes when it closes (or the page goes away).
  useEffect(() => {
    post("move");
    const bye = () => { post("leave"); };
    globalThis.addEventListener?.("pagehide", bye);
    return () => {
      globalThis.removeEventListener?.("pagehide", bye);
      if (timer.current) clearTimeout(timer.current);
      post("leave");
    };
  }, []);

  const down = (e: PointerEvent) => {
    if (!usable) return;
    touch.current = { id: e.pointerId, x: e.clientX, y: e.clientY, at: now(), moved: 0 };
    try { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); } catch { /* a synthetic pointer */ }
  };
  const move = (e: PointerEvent) => {
    const t = touch.current;
    if (!t || t.id !== e.pointerId) return;
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    if (!dx && !dy) return;
    const r = (e.currentTarget as Element).getBoundingClientRect();
    touch.current = { ...t, x: e.clientX, y: e.clientY, moved: t.moved + Math.abs(dx) + Math.abs(dy) };
    moveTo(dragBy(at.current, dx, dy, r.width, r.height));
  };
  const up = (e: PointerEvent) => {
    const t = touch.current;
    if (!t || t.id !== e.pointerId) return;
    touch.current = null;
    if (isTap(t.moved, now() - t.at)) click();
  };
  const key = (e: KeyboardEvent) => {
    if (!usable) return;
    const k = padKey(e.key, e.shiftKey, at.current);
    if (!k) return;
    e.preventDefault();
    if ("click" in k) click();
    else moveTo(k.move);
  };
  const unpair = () => { post("leave"); onUnpair?.(); };

  const last = digest?.last && digest.last.pad === pad && digest.last.seq === clickSeq ? digest.last : null;
  return (
    <section class="rh" aria-label="Remote hand">
      <div class="sl-row">
        <span class="sl-tag">{label}</span>
        <span class={`sl-tag${usable ? " ok" : " wait"}`}>{!online ? "offline" : paused ? "paused" : "your second cursor is on the Mac"}</span>
      </div>
      {paused && <p class="sl-note" role="status">{paused}</p>}
      <div
        class={`rh-pad${usable ? "" : " off"}`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the trackpad is a keyboard widget of its own (arrows move, Enter clicks), so it must take focus
        tabIndex={0}
        role="application"
        aria-label="Trackpad for the Mac. Arrow keys move your phone cursor, Shift moves further, Enter or Space clicks."
        aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Enter Space"
        aria-disabled={usable ? undefined : "true"}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { touch.current = null; }}
        onKeyDown={key}
      >
        <span class="rh-hint" aria-hidden="true">Drag to move your second cursor<br />Tap to click</span>
        <span class="rh-dot" aria-hidden="true" style={{ left: `${(pos.x * 100).toFixed(1)}%`, top: `${(pos.y * 100).toFixed(1)}%` }} />
      </div>
      <p class={`rh-last${last ? ` st-${last.state}` : ""}`} role="status" aria-live="polite">{last ? lastLine(last) : ""}</p>
      <p class="sl-note">A pointer, not a key: it can say no to the Agent, but Allow, send, pay and delete need your hand on the Mac.</p>
      {onUnpair && <button type="button" class="tb-btn danger" onClick={unpair}><Icon name="logout" size={14} />Unpair this phone</button>}
    </section>
  );
}
