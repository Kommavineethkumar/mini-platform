// Two small live-session signals the board draws itself, on top of what the kit's LiveBar and LivePeople already show.
//
// The kit already puts each reaction in the bar as a chip with a name, keeps the raised-hands count there (an icon and a
// number, the names in its label), lists "Hand up" beside each person, and tells the host when a hand goes up. What it
// leaves to the app:
//   - a reaction near the board, where people are looking: the mark rises a little and fades, never more than three at
//     once, never in the way of a press. Under reduced motion one still line says who reacted, for two seconds.
//     A screen reader hears one short line per burst ("Amy reacted"), not one per reaction.
//   - the raised hands in words beside the people in the header: "2 hands up", gone when the hands go down.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, LIVE_REACTION_MARKS, motionLevel, useLiveSession, type LiveReactionLike, type LiveSessionLike } from "@mini/kit";

/** How long a reaction floats, and the most on screen at once. */
export const FLOAT_MS = 1200;
export const FLOAT_MAX = 3;
/** How long the still line stays under reduced motion. */
export const STILL_MS = 2000;
/** Reactions that arrive within this long of each other are one burst, said once. */
export const BURST_MS = 800;

/** Who reacted, as one short sentence. */
export function reactedText(names: readonly string[]): string {
  const unique = [...new Set(names)];
  if (unique.length === 0) return "";
  if (unique.length === 1) return `${unique[0]} reacted`;
  if (unique.length === 2) return `${unique[0]} and ${unique[1]} reacted`;
  return `${unique.length} people reacted`;
}

/** The raised hands in words. Empty when none are up. */
export function handsUpText(n: number): string {
  return n <= 0 ? "" : n === 1 ? "1 hand up" : `${n} hands up`;
}

interface Float { key: string; kind: LiveReactionLike }

/** Reactions near the bottom of the board. Draws nothing until someone else reacts. */
export function ReactionFloat({ live }: { live: LiveSessionLike }) {
  const snap = useLiveSession(live);
  const seen = useRef<Set<string> | null>(null);
  const pending = useRef<string[]>([]);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const burst = useRef<ReturnType<typeof setTimeout> | null>(null);
  const still = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [floats, setFloats] = useState<Float[]>([]);
  const [line, setLine] = useState("");
  const [said, setSaid] = useState("");

  useEffect(() => () => {
    for (const t of timers.current) clearTimeout(t);
    if (burst.current) clearTimeout(burst.current);
    if (still.current) clearTimeout(still.current);
  }, []);

  const bursts = snap?.bursts;
  useEffect(() => {
    if (!bursts) return;
    const keys = new Set(bursts.map((b) => b.key));
    const before = seen.current;
    seen.current = keys;
    // What was already on screen when the board opened is not news.
    if (!before) return;
    const fresh = bursts.filter((b) => !b.me && !before.has(b.key));
    if (fresh.length === 0) return;
    const full = motionLevel() === "full";
    if (full) {
      setFloats((was) => [...was, ...fresh.map((b) => ({ key: b.key, kind: b.kind }))].slice(-FLOAT_MAX));
      for (const b of fresh) {
        const t = setTimeout(() => {
          timers.current.delete(t);
          setFloats((was) => was.filter((f) => f.key !== b.key));
        }, FLOAT_MS);
        timers.current.add(t);
      }
    }
    pending.current.push(...fresh.map((b) => b.name));
    if (burst.current) clearTimeout(burst.current);
    burst.current = setTimeout(() => {
      burst.current = null;
      const text = reactedText(pending.current);
      pending.current = [];
      setSaid(text);
      if (!full) {
        setLine(text);
        if (still.current) clearTimeout(still.current);
        still.current = setTimeout(() => { still.current = null; setLine(""); }, STILL_MS);
      }
    }, BURST_MS);
  }, [bursts]);

  return (
    <>
      {(floats.length > 0 || line) && (
        <div class="react-float" aria-hidden="true">
          {floats.map((f) => <span key={f.key} class="react-float-mark">{LIVE_REACTION_MARKS[f.kind].glyph}</span>)}
          {line && <span class="react-float-line">{line}</span>}
        </div>
      )}
      <span class="sr-only" aria-live="polite">{said}</span>
    </>
  );
}

/** "N hands up" in words beside the people in the header, while a session runs and any hand is up. */
export function HandsUp({ live }: { live: LiveSessionLike }) {
  const snap = useLiveSession(live);
  const n = snap && snap.phase === "live" ? snap.hands.length : 0;
  if (n === 0) return null;
  return <span class="hands-up"><Icon name="hand" size={12} />{handsUpText(n)}</span>;
}
