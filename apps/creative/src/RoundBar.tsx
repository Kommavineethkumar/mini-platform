// Writing round (Labs, round.ts): the round's line above the board, and the face-down piles at the foot of each lane.
import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { roomNow } from "./roomClock";
import { clockText, countText, leftText, pileText, roundLab, roundOn, type Pile, type Round } from "./round";

/** Creative's `labsRound` setting, followed live; off when Creative is not hosted. */
export function useRoundLab(): boolean {
  const [on, setOn] = useState(() => { try { return roundLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(roundLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** The longest a timer may wait: a browser fires a longer one at once. */
const MAX_WAIT = 2 ** 31 - 1;

/** Whether the round is on, drawn again only when it starts or ends: the line's own clock ticks without the board. */
export function useRoundLive(round: Round | null): boolean {
  const [, tick] = useState(0);
  const now = roomNow();
  const live = roundOn(round, now);
  const next = round === null ? null : now < round.starts ? round.starts : now < round.ends ? round.ends : null;
  useEffect(() => {
    if (next === null) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.min(MAX_WAIT, Math.max(0, next - roomNow()) + 20));
    return () => clearTimeout(t);
  }, [next]);
  return live;
}

/** The round's line: a lamp line that drains as the time goes, the time left, how full the round is, and Finish. */
export function RoundBar({ round, count, canRun, onFinish }: {
  round: Round; count: { cards: number; people: number }; canRun: boolean; onFinish: () => void;
}) {
  const [now, setNow] = useState(() => roomNow());
  useEffect(() => {
    const t = setInterval(() => setNow(roomNow()), 1000);
    return () => clearInterval(t);
  }, []);
  const total = round.ends - round.starts;
  const left = Math.max(0, round.ends - now);
  const share = total > 0 ? left / total : 0;
  const last = left <= 30_000;
  return (
    <section class={`round-bar${last ? " last" : ""}`} aria-label="Writing round">
      <span class="round-lamp" aria-hidden="true"><Icon name="edit" size={14} /></span>
      <span class="round-words">
        <strong>Writing round</strong>
        <span class="muted"> · Other people's cards stay face down until it ends.</span>
      </span>
      <span class="grow" />
      <span class="round-count muted">{countText(count)}{count.cards > 0 ? " so far" : ""}</span>
      <span class="round-clock" role="timer" aria-label={leftText(left)} title={leftText(left)}>{clockText(left)}</span>
      {canRun && <Button size="sm" kind="ghost" onClick={onFinish}>Finish now</Button>}
      <span class="round-line" aria-hidden="true" style={{ "--round-left": share.toFixed(4) } as JSX.CSSProperties} />
    </section>
  );
}

/** How many card backs a pile draws: more say nothing new. */
const BACKS = 3;

/** A lane's face-down pile: a few card backs, and in words how many and from whom. */
export function FacePile({ pile }: { pile: Pile }) {
  const text = pileText(pile);
  const shown = Math.min(BACKS, pile.n);
  return (
    <div class="face-pile" role="note" aria-label={`${text}. They turn over when the round ends.`}>
      <span class="face-backs" aria-hidden="true">
        {/* The top back is drawn again for each new card, so a card landing face down is seen dropping onto the pile. */}
        {Array.from({ length: shown }, (_, i) => {
          const top = i === shown - 1;
          return <span key={top ? `top-${pile.n}` : i} class={`face-back${top ? " drop" : ""}`} style={{ "--b": i } as JSX.CSSProperties} />;
        })}
      </span>
      <span class="face-words muted">{text}</span>
    </div>
  );
}
