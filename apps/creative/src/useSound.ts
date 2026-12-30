// Sound for live moments (Labs: Creative `labsSound`; sound.ts has the sounds and the rules). The session's one hook: it
// follows the switch and the volume, tells the engine the session's kind and how many people are in it, and plays the
// moments that already exist on Creative's board. Other streams add their own moments with one cue() call where the
// moment happens.
//
// What a session already has and how it sounds:
//   - someone else joins: their motif (two notes from their presence colour);
//   - another person's card lands: one note on the writer's step, heard from its lane's side;
//   - a live reaction from someone else: a small figure for its kind;
//   - votes shown, or a writing round's cards turning over: the reveal;
//   - the session starts: the opening; the session ends: a bloom of the motifs of the people still here;
//   - a hand goes up, heard only by whoever runs the session.
// What was already true when the board opened is never news, and for a moment after opening nobody "joins" (presence
// trickles in as the room connects).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useLiveSession, type CollabPeerLike, type LiveSessionLike } from "@mini/kit";
import { hashOf } from "./lightUp";
import type { Board, Kind } from "./model";
import { carryOverDeviceChoice } from "./playSound";
import { configureSound, cue, soundLab, volumeOf, wakeSound, type VolumeStep } from "./sound";

/** How long after the board opens before arrivals are heard. */
export const SETTLE_MS = 2500;

/** Creative's sound switch and volume, followed live. */
export function useSoundSettings(): { on: boolean; volume: VolumeStep } {
  const read = () => { try { return { on: soundLab(mini.settings), volume: volumeOf(mini.settings) }; } catch { return { on: false, volume: volumeOf(undefined) }; } };
  const [s, setS] = useState(read);
  useEffect(() => { try { return mini.on("settings", (next) => setS({ on: soundLab(next), volume: volumeOf(next) })); } catch { return undefined; } }, []);
  return s;
}

/** A person's voice: their presence hue when they are here, otherwise a steady number from their id. */
export function voiceOf(id: string | undefined, peers: readonly CollabPeerLike[]): number {
  if (!id) return 0;
  const p = peers.find((x) => x.id === id);
  return p && Number.isFinite(p.hue) ? p.hue : hashOf(id) % 8;
}

/** Where a card sits across the board, 0 (first lane) to 1 (last), or undefined when it is not on the board. */
export function laneSpot(board: Board, card: string): number | undefined {
  const n = board.lanes.length;
  const i = board.lanes.findIndex((l) => l.cards.some((c) => c.id === card));
  if (i < 0) return undefined;
  return n <= 1 ? 0.5 : i / (n - 1);
}

export interface SessionSoundProps {
  kind: Kind;
  meId: string;
  peers: readonly CollabPeerLike[];
  board: Board;
  /** Cards other people added while this person is here (Session's "New" marks). */
  arrived: ReadonlySet<string>;
  /** Votes hidden until shown. */
  hidden: boolean;
  /** A writing round is on (Labs). */
  roundLive: boolean;
  live: LiveSessionLike | null;
  ready: boolean;
  /** Playful sessions is on: its own per-person reaction notes play (playSound.ts), so reactions are not played twice. */
  playOn?: boolean;
}

export function useSessionSound({ kind, meId, peers, board, arrived, hidden, roundLive, live, ready, playOn = false }: SessionSoundProps): void {
  const { on, volume } = useSoundSettings();
  // Play sounds chosen on this device before there was one switch carries over, once.
  const carried = useRef(false);
  useEffect(() => { if (ready && !carried.current) { carried.current = true; carryOverDeviceChoice(on); } }, [ready]);
  useEffect(() => { configureSound({ on, volume, kind, people: Math.max(1, peers.length) }); }, [on, volume, kind, peers.length]);
  useEffect(() => () => configureSound({ on: false }), []);

  // Browsers keep audio asleep until a press: the first press in the session wakes it, once the switch is on.
  useEffect(() => {
    if (!on || typeof document === "undefined") return;
    const wake = () => wakeSound();
    document.addEventListener("pointerdown", wake, { capture: true, passive: true });
    document.addEventListener("keydown", wake, { capture: true });
    return () => {
      document.removeEventListener("pointerdown", wake, { capture: true });
      document.removeEventListener("keydown", wake, { capture: true });
    };
  }, [on]);

  const opened = useRef(0);
  useEffect(() => { opened.current = ready ? Date.now() : 0; }, [ready]);
  const settled = () => opened.current > 0 && Date.now() - opened.current >= SETTLE_MS;

  // Someone joins.
  const here = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set(peers.map((p) => p.id).filter((id) => id && id !== meId));
    const before = here.current;
    here.current = ids;
    if (!before || !on || !settled()) return;
    for (const p of peers) if (p.id && p.id !== meId && !before.has(p.id)) cue("join", { voice: p.hue });
  }, [peers, meId, on]);

  // Another person's card lands. The first readable board is a baseline, not news. A New mark can outlive its card
  // or the view it came from, and cannot sound for a card outside the board this person now sees.
  const heardCards = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const before = heardCards.current;
    heardCards.current = ready ? arrived : null;
    if (!before || !on || !ready) return;
    for (const id of arrived) {
      if (before.has(id)) continue;
      const card = board.lanes.flatMap((l) => l.cards).find((c) => c.id === id)?.card;
      if (!card) continue;
      cue("land", { lane: laneSpot(board, id), voice: voiceOf(card.by?.id, peers), mine: card.by?.id === meId });
    }
  }, [arrived, ready]);

  // Votes shown, or a round's cards turning over.
  const heardHidden = useRef<boolean | null>(null);
  useEffect(() => {
    const before = heardHidden.current;
    heardHidden.current = ready ? hidden : null;
    if (on && ready && before === true && !hidden) cue("reveal");
  }, [hidden, ready]);
  const heardRound = useRef<boolean | null>(null);
  useEffect(() => {
    const before = heardRound.current;
    heardRound.current = ready ? roundLive : null;
    if (on && ready && before === true && !roundLive) cue("reveal");
  }, [roundLive, ready]);

  // The live session: start, end, reactions and hands.
  const snap = useLiveSession(live);
  const heard = useRef<{ live: LiveSessionLike; phase: string; bursts: Set<string>; hands: Set<string> } | null>(null);
  useEffect(() => {
    if (!live || !snap || !ready) { heard.current = null; return; }
    const before = heard.current?.live === live ? heard.current : null;
    heard.current = { live, phase: snap.phase, bursts: new Set(snap.bursts.map((b) => b.key)), hands: new Set(snap.hands.map((h) => h.id)) };
    if (!before || !on) return;
    if (before.phase !== "live" && snap.phase === "live") cue("start");
    if (before.phase === "live" && snap.phase === "ended") cue("celebrate", { voices: peers.map((p) => p.hue) });
    if (!playOn) for (const b of snap.bursts) if (!before.bursts.has(b.key)) cue("react", { reaction: b.kind, voice: b.hue ?? voiceOf(b.id, peers), mine: b.me });
    if (snap.me.host) for (const h of snap.hands) if (!before.hands.has(h.id) && h.id !== snap.me.id) cue("hand");
  }, [snap, live, ready, playOn]);
}

/**
 * The same, as a part of the session screen that draws nothing. It follows the live session itself, so a reaction or a
 * raised hand is heard without the whole session screen being drawn again (test/crowd-scale.bench.test.tsx).
 */
export function SessionSound(props: SessionSoundProps): null {
  useSessionSound(props);
  return null;
}
