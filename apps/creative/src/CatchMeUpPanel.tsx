// Catch me up (Labs; catchMeUp.ts): the panel that tells someone who walked in late, or looked away, what happened and
// where everyone is now, with a ribbon of the minutes they missed, Replay to watch them back in a few seconds and Take me
// there to join in. It reads the room and the live session on this device and writes nothing back.
import type { JSX, RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, motionLevel, peerHue, peerInitials, type CollabPeerLike } from "@mini/kit";
import { mini, type LiveSession } from "@mini/sdk";
import { lastSeen } from "./catchUp";
import {
  AWAY_MS, CATCH_ME_UP_LABEL, catchMeUpLab, IDLE_MS, lateSince, playheadText, replayPlan, ribbonAt, storyOf,
  type Coming, type LiveFacts, type Mode, type Story,
} from "./catchMeUp";
import { onDevice } from "./kept";
import { focusLost } from "./keepFocus";
import { hashOf } from "./lightUp";
import type { Board, Entry, Item } from "./model";
import type { Round } from "./round";
import "./catchMeUp.css";

const ARRIVED = (scope: string, session: string) => `creative.arrived.${scope}.${session}`;

/** Whether this person has been in the session on this device before (either catch-up lab remembers it). */
function arrivedBefore(scope: string, session: string): boolean {
  if (lastSeen(scope, session) !== null) return true;
  // Not known (what was kept could not be read): never call anyone late.
  return !onDevice.known || onDevice.getItem(ARRIVED(scope, session)) !== null;
}
function rememberArrived(scope: string, session: string): void {
  onDevice.setItem(ARRIVED(scope, session), String(Date.now()));
}

/** The lab's switch, followed live. */
function useCatchMeUpLab(): boolean {
  const [on, setOn] = useState(() => { try { return catchMeUpLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(catchMeUpLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** What the live session says about itself, read when it changes; null outside a running session. */
function useLiveFacts(live: LiveSession | null, on: boolean): LiveFacts | null {
  const read = useCallback((): LiveFacts | null => {
    const s = live?.snapshot();
    if (s?.phase !== "live" || !s.state) return null;
    return {
      host: s.state.host.name, hostIsMe: s.me.host, startedAt: s.state.startedAt,
      timer: s.state.timer ? { label: s.state.timer.label, endsAt: s.state.timer.endsAt } : null,
      spotlight: s.state.spotlight,
      focus: s.people.filter((p) => !p.me && p.focus).map((p) => p.focus as string),
    };
  }, [live]);
  const [facts, setFacts] = useState<LiveFacts | null>(() => (on ? read() : null));
  useEffect(() => {
    if (!on || !live) { setFacts(null); return; }
    setFacts(read());
    return live.subscribe(() => setFacts(read()));
  }, [live, on, read]);
  return facts;
}

/** Who came and went while the session was open here, with when: the room says who is here, not when they arrived. */
function useComings(peers: readonly CollabPeerLike[], me: string, on: boolean): readonly Coming[] {
  const log = useRef<Coming[]>([]);
  const here = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!on) { here.current = null; log.current = []; return; }
    const now = Date.now();
    const names = new Set(peers.filter((p) => p.id !== me).map((p) => p.name.trim()).filter(Boolean));
    const was = here.current;
    if (was) {
      for (const n of names) if (!was.has(n)) log.current.push({ name: n, at: now, joined: true });
      for (const n of was) if (!names.has(n)) log.current.push({ name: n, at: now, joined: false });
      if (log.current.length > 200) log.current = log.current.slice(-200);
    }
    here.current = names;
  }, [peers, me, on]);
  return log.current;
}

export interface CatchMeUpProps {
  live: LiveSession | null;
  scope: string | null;
  session: string;
  /** The board has loaded for this room. */
  ready: boolean;
  /** The entries this person may see (face-down cards left out). */
  entries: readonly Entry<Item>[];
  board: Board;
  me: string;
  veiled: boolean;
  round: Round | null;
  peers: readonly CollabPeerLike[];
  hues: ReadonlyMap<string, number>;
  lanesRef: RefObject<HTMLElement>;
  narrow: boolean;
  showLane: (i: number) => void;
  /** Called before it goes to cards on the board, so a search that hides some of them lets go. */
  onJump?: () => void;
}

interface Open { mode: Mode; since: number; at: number }

/** Custom properties for the styles, which the JSX types do not know. */
const vars = (v: Record<string, string | number>): JSX.CSSProperties => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)])) as JSX.CSSProperties;

const faceOf = (name: string, hues: ReadonlyMap<string, number>) => ({ name, initials: peerInitials(name), hue: hues.get(name) ?? peerHue(hashOf(name)) });

/** Lifts one card for a moment, in place, with nothing left behind once it settles. */
function lift(el: HTMLElement, delay: number, strong: boolean): Animation | null {
  if (typeof el.animate !== "function") return null;
  const glow = getComputedStyle(el).getPropertyValue("--k").trim() || "currentColor";
  return el.animate(
    [
      { transform: "none", outline: `2px solid transparent`, outlineOffset: "0px" },
      { transform: `translateY(-3px) scale(${strong ? 1.04 : 1.025})`, outline: `2px solid ${glow}`, outlineOffset: "2px", offset: 0.35 },
      { transform: "none", outline: `2px solid transparent`, outlineOffset: "6px" },
    ],
    { duration: strong ? 900 : 620, delay, easing: "cubic-bezier(.2,.9,.3,1.2)" },
  );
}

export function CatchMeUp(props: CatchMeUpProps) {
  const { live, scope, session, ready, entries, board, me, veiled, round, peers, hues, lanesRef, narrow, showLane, onJump } = props;
  const on = useCatchMeUpLab();
  const facts = useLiveFacts(live, on);
  const comings = useComings(peers, me, on);
  const [open, setOpen] = useState<Open | null>(null);
  // The latest of everything, for the listeners below, which are set up once.
  const now = useRef({ entries, board, me, veiled, facts, round, comings });
  now.current = { entries, board, me, veiled, facts, round, comings };

  const tell = useCallback((mode: Mode, since: number) => {
    const at = Date.now();
    const n = now.current;
    const story = storyOf({ mode, since, now: at, entries: n.entries, board: n.board, me: n.me, veiled: n.veiled, live: n.facts, round: n.round, comings: n.comings });
    if (story) setOpen({ mode, since, at });
  }, []);

  // Walking in late: once the board and the live session have settled on this visit, the first time on this device.
  const arrivalRead = useRef(false);
  useEffect(() => { arrivalRead.current = false; setOpen(null); }, [session, scope]);
  useEffect(() => {
    if (!on || !ready || !scope || arrivalRead.current) return;
    const t = setTimeout(() => {
      arrivalRead.current = true;
      const first = !arrivedBefore(scope, session);
      rememberArrived(scope, session);
      if (!first) return;
      const n = now.current;
      const since = lateSince(n.entries, n.me, n.facts, Date.now());
      if (since !== null) tell("late", since);
    }, 700);
    return () => clearTimeout(t);
  }, [on, ready, scope, session, tell]);

  // Looking away: the page hidden for a few minutes, or nothing touched for longer while it is in sight.
  useEffect(() => {
    if (!on || !scope) return;
    let hiddenAt: number | null = document.visibilityState === "hidden" ? Date.now() : null;
    let lastInput = Date.now();
    const seen = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
      const from = hiddenAt;
      hiddenAt = null;
      lastInput = Date.now();
      if (from !== null && Date.now() - from >= AWAY_MS) tell("away", from);
    };
    const touched = () => {
      const was = lastInput;
      lastInput = Date.now();
      if (document.visibilityState === "visible" && lastInput - was >= IDLE_MS) tell("away", was);
    };
    document.addEventListener("visibilitychange", seen);
    const kinds = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const k of kinds) addEventListener(k, touched, { passive: true, capture: true });
    return () => {
      document.removeEventListener("visibilitychange", seen);
      for (const k of kinds) removeEventListener(k, touched, { capture: true });
    };
  }, [on, scope, tell]);
  useEffect(() => { if (!on) setOpen(null); }, [on]);

  // The story stays true to the board as it is (a card removed since drops out), told as of when it opened; where
  // everyone is now follows the live session.
  const story: Story | null = useMemo(() => {
    if (!open) return null;
    const s = storyOf({ mode: open.mode, since: open.since, now: open.at, entries, board, me, veiled, live: facts, round, comings });
    return s;
  }, [open, entries, board, me, veiled, facts, round, comings]);

  const [play, setPlay] = useState<{ x: number; lit: number; at: number; step: number } | null>(null);
  const [caughtUp, setCaughtUp] = useState(false);
  const [said, setSaid] = useState("");
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const stopReplay = useCallback(() => { for (const t of timers.current) clearTimeout(t); timers.current = []; setPlay(null); }, []);
  // Closed from inside it, the keyboard goes back to where it was before it came in, else to the board.
  const panel = useRef<HTMLElement>(null), before = useRef<HTMLElement | null>(null), handOn = useRef(false);
  const close = useCallback(() => { handOn.current = !!panel.current?.contains(document.activeElement); stopReplay(); setOpen(null); setCaughtUp(false); }, [stopReplay]);
  useLayoutEffect(() => {
    if (open || !handOn.current) return;
    handOn.current = false;
    if (!focusLost()) return;
    const lanes = lanesRef.current, was = before.current;
    (was?.isConnected ? was : lanes?.querySelector<HTMLElement>('section.lane:not([hidden]) .card[tabindex="0"]') ?? lanes?.querySelector<HTMLElement>("section.lane:not([hidden]) .lane-add textarea"))?.focus();
  }, [open]);
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);
  useEffect(() => { setCaughtUp(false); stopReplay(); }, [open, stopReplay]);

  const cardEl = (id: string) => lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`) ?? null;
  const laneOf = (id: string) => board.lanes.findIndex((l) => l.cards.some((c) => c.id === id));

  const replay = () => {
    if (!story) return;
    onJump?.();
    stopReplay();
    setCaughtUp(false);
    const withCards = story.moments.filter((m) => m.card !== null && board.lanes.some((l) => l.cards.some((c) => c.id === m.card)));
    const plan = replayPlan(withCards.length);
    withCards.forEach((m, i) => {
      timers.current.push(setTimeout(() => {
        setPlay({ x: ribbonAt(m.at, story.since, story.now), lit: i, at: m.at, step: plan.step });
        const el = m.card ? cardEl(m.card) : null;
        if (!el) return;
        const r = el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) el.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
        lift(el, 0, false);
      }, i * plan.step));
    });
    timers.current.push(setTimeout(() => {
      setPlay({ x: 1, lit: withCards.length, at: story.now, step: 500 });
      timers.current.push(setTimeout(() => { setPlay(null); setCaughtUp(true); }, 600));
    }, plan.total - 400));
  };

  const takeMeThere = () => {
    if (!story) return;
    onJump?.();
    const target = story.nowCard;
    const laneIndex = target ? laneOf(target) : story.nowLane ? board.lanes.findIndex((l) => l.lane.id === story.nowLane) : -1;
    if (narrow && laneIndex >= 0) showLane(laneIndex);
    const full = motionLevel() === "full";
    setTimeout(() => {
      const el = target ? cardEl(target) : laneIndex >= 0 ? lanesRef.current?.querySelectorAll<HTMLElement>("section.lane")[laneIndex] ?? null : null;
      if (!el) return;
      el.scrollIntoView?.({ block: "center", inline: "nearest", behavior: full ? "smooth" : "auto" });
      if (full && target) lift(el, 250, true);
      // The keyboard goes where the group is, so the next key joins in.
      const focusable = el.matches("[tabindex], button, textarea") ? el : el.querySelector<HTMLElement>("[tabindex], textarea, button");
      focusable?.focus({ preventScroll: true });
    }, narrow ? 260 : 0);
    close();
  };

  // Said once for screen readers a moment after it opens (a live region only speaks what changes), and once at the end of Replay.
  useEffect(() => {
    if (!story) { setSaid(""); return; }
    const t = setTimeout(() => setSaid(caughtUp ? "You're caught up." : [story.lead, story.nowText ? `Now: ${story.nowText}` : ""].filter(Boolean).join(" ")), 250);
    return () => clearTimeout(t);
    // Only when it opens or Replay ends, not on every board change.
  }, [open, caughtUp]);

  // Escape lets it go from anywhere inside it.
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };

  if (!on) return null;
  if (!story) return <span class="sr-only" role="status">{said}</span>;
  const faces = story.people.slice(0, 4).map((n) => faceOf(n, hues));
  const canReplay = motionLevel() === "full" && story.moments.filter((m) => m.card !== null).length >= 2;
  const canGo = story.nowCard !== null || story.nowLane !== null;
  const card = (id: string | null) => (id ? board.lanes.flatMap((l) => l.cards).find((c) => c.id === id)?.card : undefined);
  const playing = play !== null;
  return (
    <section class={`catchme${playing ? " playing" : ""}${caughtUp ? " caught" : ""}`} data-mode={story.mode} aria-label={CATCH_ME_UP_LABEL} onKeyDown={onKey} ref={panel}
      onFocusIn={(e) => { const from = e.relatedTarget; if (from instanceof HTMLElement && !panel.current?.contains(from)) before.current = from; }}>
      <span class="sr-only" role="status">{said}</span>
      <div class="catchme-head">
        {faces.length > 0 && (
          <span class="catchme-faces" aria-hidden="true">
            {faces.map((f, i) => <span key={f.name} class="catchme-face" data-peer-hue={f.hue} style={vars({ "--i": i })}>{f.initials}</span>)}
          </span>
        )}
        <p class="catchme-lead">{caughtUp ? "You're caught up." : story.lead}</p>
        <IconButton icon="x" label="Close catch-up" size={14} onClick={close} />
      </div>
      <div class="catchme-ribbon" aria-hidden="true">
        <span class="catchme-track" />
        {story.moments.map((m, i) => {
          const lit = play ? story.moments.filter((x) => x.card !== null).indexOf(m) <= play.lit && m.card !== null : false;
          return <span key={`${m.at}-${i}`} class={`catchme-dot${m.card ? "" : " quiet"}${lit ? " lit" : ""}`} data-peer-hue={m.by ? hues.get(m.by) ?? peerHue(hashOf(m.by)) : undefined} style={vars({ "--x": ribbonAt(m.at, story.since, story.now).toFixed(4), "--i": i })} />;
        })}
        {play && <span class="catchme-playhead" style={vars({ "--x": play.x.toFixed(4), "--step": `${Math.round(play.step)}ms` })}><span class="catchme-when">{playheadText(play.at, story.now)}</span></span>}
        <span class="catchme-end start">{playheadText(story.since, story.now)}</span>
        <span class="catchme-end">Now</span>
      </div>
      <ul class="catchme-beats">
        {story.beats.map((b, i) => (
          <li key={`${b.icon}-${i}`} class="catchme-beat" style={vars({ "--i": i })}><Icon name={b.icon} size={14} /><span>{b.text}</span></li>
        ))}
      </ul>
      {story.nowText && (
        <p class="catchme-now"><span class="catchme-pulse" aria-hidden="true" /><strong>Now</strong> <span>{story.nowText}</span></p>
      )}
      <div class="catchme-actions">
        {canGo && <Button kind="primary" size="sm" icon="right" onClick={takeMeThere} title={card(story.nowCard)?.text}>Take me there</Button>}
        {canReplay && <Button size="sm" icon={playing ? "stop" : "play"} onClick={playing ? stopReplay : replay} pressed={playing}>{playing ? "Stop" : "Replay"}</Button>}
        <Button kind="ghost" size="sm" onClick={close}>Got it</Button>
      </div>
    </section>
  );
}
