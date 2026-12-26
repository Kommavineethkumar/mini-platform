// The one live-session signal the board draws itself, on top of what the kit's LiveBar and LivePeople already show.
//
// The kit already puts each reaction in the bar as a chip with a name, keeps the raised-hands count there (an icon and a
// number, the names in its label), lists "Hand up" beside each person, and tells the host when a hand goes up. What it
// leaves to the app:
//   - a reaction near the board, where people are looking: the mark rises a little and fades, never more than three at
//     once, never in the way of a press. Under reduced motion one still line says who reacted, for two seconds.
//     A screen reader hears one short line per burst ("Amy reacted"), not one per reaction.
//
// Raised hands are the kit's alone: the bar's count (a button that opens People and takes the keyboard there, every name
// in its label), the person's own pressed Raise hand, "Hand up" beside each person in People, and the host hearing "Amy
// raised a hand". Creative once added "2 hands up" in the header as well; three places said one thing, so it went.
import { useEffect, useRef, useState } from "preact/hooks";
import { LIVE_REACTION_MARKS, motionLevel, useLiveSession, type LiveReactionLike, type LiveSessionLike } from "@mini/kit";
import { reactedFold, say } from "./voice";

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

interface Float { key: string; kind: LiveReactionLike }

/**
 * Reactions near the bottom of the board. Draws nothing until someone else reacts. With `floats` off (Playful sessions in
 * Labs draws its own marks, PlayLayer.tsx) only the reduced-motion line and the screen reader's sentence are left.
 */
export function ReactionFloat({ live, floats: drawFloats = true }: { live: LiveSessionLike; floats?: boolean }) {
  const snap = useLiveSession(live);
  const seen = useRef<Set<string> | null>(null);
  const pending = useRef<string[]>([]);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const burst = useRef<ReturnType<typeof setTimeout> | null>(null);
  const still = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [floats, setFloats] = useState<Float[]>([]);
  const [line, setLine] = useState("");
  const [said, setSaid] = useState<{ seq: number; text: string } | null>(null);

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
    if (full && drawFloats) {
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
      const names = pending.current;
      const text = reactedText(names);
      pending.current = [];
      // With the session's one voice on (Labs, voice.ts), the burst goes through it, so it waits its turn and folds with
      // other reactions waiting; otherwise this region says it. Distinct bursts can have the same words: a new child
      // goes into the same live region each time.
      const voiced = [...new Set(names)].map((who) => say({ text: `${who} reacted`, level: "news", topic: "reacted", who, fold: reactedFold })).some(Boolean);
      if (!voiced) setSaid(was => ({ seq: (was?.seq ?? 0) + 1, text }));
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
          {floats.map((f) => <span key={f.key} class="react-float-mark" data-kind={f.kind}>{LIVE_REACTION_MARKS[f.kind].glyph}</span>)}
          {line && <span class="react-float-line">{line}</span>}
        </div>
      )}
      <span class="sr-only" aria-live="polite">{said && <span key={said.seq}>{said.text}</span>}</span>
    </>
  );
}
