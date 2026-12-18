// Occasions (Labs, occasions.ts): what the board draws when the lab is on.
//
//   - useOccasion: today's occasion on this device, looked at again every little while, and "Happy new year" put on the
//     board's moment line when the room is together as the clock goes past midnight into a new year.
//   - OccasionLights: on an occasion, a string of lights across the top of the lanes, one bulb per person here in their
//     colour (mine in the accent), the empty sockets dark glass. A bulb lights with a small swing of the wire when someone
//     comes in; each moment on the shared line sends a ripple of light along the wire. A tag hangs from the first hook with
//     the occasion's line when the board opens (once a day on this device), then folds up to a small label at the end.
//
// It takes no pointer and no keyboard, and a screen reader hears the occasion's line once. Under reduced motion the bulbs
// keep still and lit, nothing swings or ripples, and the tag simply shows and goes.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { motionLevel, peerHue } from "@mini/kit";
import { mini } from "@mini/sdk";
import { onShown, pushMoment } from "./momentLine";
import {
  CHASE_MS, deviceZone, localDay, newYearMoment, occasionAt, occasionDayKey, occasionsLab, sagAt, SOCKETS, socketsFor, TAG_MS,
  type Occasion,
} from "./occasions";
import "./occasions.css";

/** Whether the Occasions lab is on, kept up to date as Settings change. */
export function useOccasionsLab(): boolean {
  const [on, setOn] = useState(() => { try { return occasionsLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(occasionsLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** How often the clock is looked at again, for a day that changes while the board is open. */
const TICK_MS = 15_000;

/**
 * Today's occasion while `on`, or null. Every TICK_MS the day is looked at again; when a new year begins between two
 * looks, "Happy new year" goes on the moment line for the `here` people in the room.
 */
export function useOccasion(on: boolean, here: number): Occasion | null {
  const [o, setO] = useState<Occasion | null>(() => (on ? occasionAt(new Date()) : null));
  const people = useRef(here);
  people.current = here;
  useEffect(() => {
    if (!on) { setO(null); return; }
    const zone = deviceZone();
    let was = localDay(new Date(), zone);
    const look = () => {
      const at = new Date();
      const day = localDay(at, zone);
      const m = newYearMoment(was, day, people.current);
      was = day;
      const next = occasionAt(at, zone);
      setO((w) => (w?.id === next?.id && w?.year === next?.year ? w : next));
      if (m) pushMoment(m);
    };
    look();
    const t = setInterval(look, TICK_MS);
    return () => clearInterval(t);
  }, [on]);
  return o;
}

/** "Seen today" for the tag, kept on this device. */
const TAG_KEY = "creative.occasions.tag";
function tagSeen(key: string): boolean {
  try { return localStorage.getItem(TAG_KEY) === key; } catch { return false; }
}
function markTag(key: string): void {
  try { localStorage.setItem(TAG_KEY, key); } catch { /* storage refused: the tag shows again next time */ }
}

// The wire as a line through the sockets' height, in a 1000 × 24 box stretched to the lanes' width.
const WIRE_TOP = 3;
const WIRE_DROP = 13;
const wireY = (x: number) => WIRE_TOP + sagAt(x) * WIRE_DROP;
const WIRE = Array.from({ length: 61 }, (_, i) => `${(i / 60) * 1000},${wireY(i / 60).toFixed(2)}`).join(" ");

/**
 * A string of lights across the top of the lanes during `occasion`. `here` is everyone here by id, me included, and
 * `hues` their colours in the same order (mine null).
 */
export function OccasionLights({ occasion, here, hues }: { occasion: Occasion; here: readonly string[]; hues: readonly (number | null)[] }) {
  const full = motionLevel() === "full";
  const sockets = useMemo(() => socketsFor(here.length), [here.length]);
  const bySocket = useMemo(() => {
    const m = new Map<number, { id: string; hue: number | null }>();
    here.forEach((id, i) => { const s = sockets[i]; if (s !== undefined && !m.has(s)) m.set(s, { id, hue: hues[i] ?? null }); });
    return m;
  }, [here, hues, sockets]);

  // A bulb that has just lit (someone came in) flares once, and the wire swings a little with it.
  const known = useRef<Set<string> | null>(null);
  const [flare, setFlare] = useState<{ ids: Set<string>; key: number } | null>(null);
  useEffect(() => {
    const before = known.current;
    known.current = new Set(here);
    if (!before) return;
    const fresh = here.filter((id) => !before.has(id));
    if (fresh.length === 0) return;
    const key = Date.now();
    setFlare({ ids: new Set(fresh), key });
    const t = setTimeout(() => setFlare((f) => (f?.key === key ? null : f)), CHASE_MS);
    return () => clearTimeout(t);
  }, [here]);

  // Each moment on the shared line sends one ripple of light along the wire.
  const [chase, setChase] = useState(0);
  useEffect(() => onShown(() => setChase((n) => n + 1)), []);
  useEffect(() => {
    if (chase === 0) return;
    const t = setTimeout(() => setChase(0), CHASE_MS + 400);
    return () => clearTimeout(t);
  }, [chase]);

  // The tag hangs down with the occasion's line when the board opens, once a day here, then folds up to a label.
  const dayKey = occasionDayKey(occasion, localDay(new Date(), deviceZone()));
  const [tag, setTag] = useState<"down" | "up">(() => (tagSeen(dayKey) ? "up" : "down"));
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (tagSeen(dayKey)) { setTag("up"); return; }
    markTag(dayKey);
    setTag("down");
    setSaid(occasion.line);
    const t = setTimeout(() => setTag("up"), TAG_MS);
    return () => clearTimeout(t);
  }, [dayKey, occasion.line]);

  return (
    <div class="occasion-lights" data-tone={occasion.tone} data-still={full ? undefined : ""} data-swing={flare && full ? flare.key : undefined}>
      <div class="occasion-wire" aria-hidden="true">
        <svg viewBox="0 0 1000 24" preserveAspectRatio="none" focusable="false" aria-hidden="true"><polyline points={WIRE} /></svg>
        {Array.from({ length: SOCKETS }, (_, i) => {
          const x = (i + 0.5) / SOCKETS;
          const who = bySocket.get(i);
          const lit = who !== undefined;
          return (
            <i key={i} class="occasion-bulb" data-lit={lit ? "" : undefined}
              data-me={lit && who.hue === null ? "" : undefined} data-peer-hue={lit && who.hue !== null ? peerHue(who.hue) : undefined}
              data-flare={lit && flare?.ids.has(who.id) ? "" : undefined}
              data-chase={chase > 0 && full ? chase : undefined}
              style={{ left: `${x * 100}%`, top: `${(wireY(x) / 24) * 100}%`, "--i": i, "--k": (i * 7) % 5 }} />
          );
        })}
      </div>
      <span class="occasion-tag" data-up={tag === "up" ? "" : undefined} title={occasion.name} aria-hidden="true">
        <span class="occasion-tag-mark">✺</span>
        <span class="occasion-tag-text">{tag === "up" ? occasion.name : occasion.line}</span>
      </span>
      <span class="sr-only" aria-live="polite">{said}</span>
    </div>
  );
}
