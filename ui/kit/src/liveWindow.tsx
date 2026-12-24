// LiveWindow: a small window on something live that happens elsewhere (a Creative session, first), drawn inside another app
// (a note, first). Glance at it and you see the shape of the room: each lane as a little column whose bar grows as cards land
// in it, the newest cards' words arriving one by one in a ticker, who is there as their colours, and whether it is busy right
// now. Hop in opens the real thing. The window knows nothing about where its data comes from: the caller gives it a snapshot
// and says whether it is live.
//
// Motion (docs/design/live-windows.md "How it moves"): a new card drops into its lane's column with a spring, the lane's
// count rolls (RollingCount), its bar grows, and the ticker slides the new words in over the old. While a card has arrived in
// the last two minutes the live dot breathes. When the source stops answering, the window keeps its last snapshot, dims a
// little and says how long ago it was seen, so it never lies about being live. Reduced motion (Settings › General › Motion,
// else the system): nothing drops, breathes or slides; the numbers and words still change. Colours are theme tokens only;
// people are their `--peer-N` hue. CSS in liveWindow.css.
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "./components";
import { RollingCount } from "./doorway";
import "./liveWindow.css";

export interface LiveWindowLane { title: string; count: number }
export interface LiveWindowCard { id: string; text: string; lane: number }

export interface LiveWindowProps {
  title: string;
  /** What kind of thing it is, in words ("Brainstorm"), and its icon. */
  kind: string;
  icon?: string;
  lanes: readonly LiveWindowLane[];
  /** The newest cards, oldest first. */
  latest: readonly LiveWindowCard[];
  /** When the newest card was written (ms), when known. */
  last?: number;
  /** Who else is there now, when the source can tell: how many and the first few presence hues (0-7). */
  here?: { count: number; hues: readonly number[] } | null;
  /** Whether the source is answering now. False: this is the last snapshot, seen at `seenAt`. */
  live: boolean;
  seenAt?: number;
  /** The moment to measure "just now" from; the window ticks it itself every half minute when not given. */
  now?: number;
  /** Open the real thing. */
  onHopIn: () => void;
  /** The Hop in button's words; "Hop in" by default. */
  hopLabel?: string;
  /** What the window says when it is not live: where to go to make it live ("Open Creative to watch it live"). */
  offline?: string;
}

/** Within this long of the newest card, the window counts as busy and its dot breathes. */
export const LIVE_WINDOW_BUSY_MS = 2 * 60_000;
const TICK_MS = 30_000;

/** "just now", "4 min ago", "2 h ago", "3 days ago". */
export function agoWords(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? "day" : "days"} ago`;
}

/** The one short line beside the title: busy now, quiet for a while, or seen some time ago. */
export function liveWindowStatus(p: Pick<LiveWindowProps, "live" | "last" | "seenAt">, now: number): { text: string; busy: boolean } {
  if (!p.live) return { text: p.seenAt ? `Seen ${agoWords(p.seenAt, now)}` : "Not open", busy: false };
  if (p.last !== undefined && now - p.last < LIVE_WINDOW_BUSY_MS) return { text: "Live now", busy: true };
  if (p.last !== undefined) return { text: `Live · last card ${agoWords(p.last, now)}`, busy: false };
  return { text: "Live · no cards yet", busy: false };
}

/** The ids in `next` that were not in `prev`: the cards that just arrived (none on the first look). */
export function arrivedIds(prev: ReadonlySet<string> | null, next: readonly { id: string }[]): Set<string> {
  const out = new Set<string>();
  if (!prev) return out;
  for (const c of next) if (!prev.has(c.id)) out.add(c.id);
  return out;
}

function useNow(given: number | undefined): number {
  const [now, setNow] = useState(() => given ?? Date.now());
  useEffect(() => {
    if (given !== undefined) return;
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, [given]);
  return given ?? now;
}

export function LiveWindow(p: LiveWindowProps): JSX.Element {
  const now = useNow(p.now);
  // Which cards just arrived, and how many each lane just gained, against the last snapshot drawn.
  const seen = useRef<Set<string> | null>(null);
  const arrived = arrivedIds(seen.current, p.latest);
  useEffect(() => { seen.current = new Set(p.latest.map((c) => c.id)); });
  const status = liveWindowStatus(p, now);
  const top = Math.max(1, ...p.lanes.map((l) => l.count));
  const newest = p.latest.at(-1);
  const total = p.lanes.reduce((n, l) => n + l.count, 0);
  const hues = p.here?.hues ?? [];
  const recent = p.latest.slice(-3).reverse();
  return (
    <section class="livewin" data-live={p.live ? "true" : "false"} data-busy={status.busy ? "true" : undefined} aria-label={`${p.kind}: ${p.title}`}>
      <header class="livewin-head">
        <span class="livewin-kind" aria-hidden="true"><Icon name={p.icon ?? "zap"} size={14} /></span>
        <span class="livewin-title">{p.title}</span>
        <span class="livewin-status"><span class="livewin-dot" aria-hidden="true" />{status.text}</span>
      </header>

      <div class="livewin-meta">
        <span class="livewin-total"><RollingCount value={total} /> {total === 1 ? "card" : "cards"}</span>
        {p.here && p.here.count > 0 && (
          <span class="livewin-here">
            <span class="livewin-hues" aria-hidden="true">
              {hues.map((h, i) => <span key={`${i}-${h}`} class="livewin-hue" style={{ "--peer": `var(--peer-${h})` } as JSX.CSSProperties} />)}
            </span>
            <span>{p.here.count} here now</span>
          </span>
        )}
      </div>

      {p.lanes.length > 0 && (
        <ul class="livewin-lanes" role="list" aria-label="Lanes">
          {p.lanes.map((l, i) => {
            const landed = p.latest.filter((c) => c.lane === i && arrived.has(c.id)).length;
            return (
              <li key={`${i}-${l.title}`} class="livewin-lane" data-landed={landed > 0 ? "true" : undefined} aria-label={`${l.title}: ${l.count} ${l.count === 1 ? "card" : "cards"}`}>
                <span class="livewin-bar" aria-hidden="true" style={{ "--fill": String(l.count / top) } as JSX.CSSProperties}>
                  <span class="livewin-fill" />
                  {landed > 0 && <span key={`drop-${p.latest.at(-1)?.id}`} class="livewin-drop" />}
                </span>
                <span class="livewin-lane-count" aria-hidden="true"><RollingCount value={l.count} /></span>
                <span class="livewin-lane-title" aria-hidden="true">{l.title}</span>
              </li>
            );
          })}
        </ul>
      )}

      {/* The newest words, arriving: one at a time, polite, never a list re-read from the start. */}
      <div class="livewin-ticker" aria-live="polite" aria-atomic="true">
        {newest
          ? <span key={newest.id} class="livewin-tick" data-new={arrived.has(newest.id) ? "true" : undefined}>
              <span class="livewin-tick-lane">{p.lanes[newest.lane]?.title ?? ""}</span> {newest.text}
            </span>
          : <span class="livewin-tick livewin-quiet">Nothing written yet.</span>}
      </div>
      {recent.length > 1 && (
        <ul class="livewin-recent" role="list" aria-label="Before that">
          {recent.slice(1).map((c) => <li key={c.id} class="livewin-recent-card">{c.text}</li>)}
        </ul>
      )}

      <footer class="livewin-foot">
        {!p.live && p.offline && <span class="livewin-offline">{p.offline}</span>}
        <Button kind="primary" size="sm" icon="right" class="livewin-hop" onClick={p.onHopIn}>{p.hopLabel ?? "Hop in"}</Button>
      </footer>
    </section>
  );
}
