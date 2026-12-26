// Agree together (Labs, agree.ts): the card on the table above the board, a button cut into one segment per person
// here that fills while it is held, and, for the person running the session, Decide and Take it off the table.
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { agreeLab, agreeText, everyoneAgrees, HOLD_MS, segmentsOf, sealNames, sealText, type Sealed, type Segment } from "./agree";
import { oneLine, type Card, type Person } from "./model";

/** Creative's `labsAgree` setting, followed live; off when Creative is not hosted. */
export function useAgreeLab(): boolean {
  const [on, setOn] = useState(() => { try { return agreeLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(agreeLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** The segments, as a row: each fills as the people it stands for agree, and the one being held fills as it is held. */
function Segments({ segments, holding, me }: { segments: Segment[]; holding: boolean; me: string }) {
  return (
    <span class="agree-segs" aria-hidden="true">
      {segments.map((s, i) => {
        const mine = s.people.some((p) => p.id === me);
        const full = s.agreed === s.people.length;
        const part = !full && s.agreed > 0;
        return (
          <span
            key={s.people[0]?.id ?? i}
            class={`agree-seg${full ? " yes" : part ? " part" : ""}${mine ? " mine" : ""}${mine && holding && !full ? " filling" : ""}`}
            style={{ "--i": i, "--part": (s.agreed / s.people.length).toFixed(3) } as JSX.CSSProperties}
            title={s.people.map((p) => p.name).join(", ")}
          />
        );
      })}
    </span>
  );
}

/**
 * The hold button. A pointer holds it for {@link HOLD_MS}; letting go early agrees to nothing and says to keep holding.
 * A keyboard or a screen reader presses it once (a click with no pointer behind it), which agrees at once.
 */
function HoldToAgree({ segments, me, onAgree }: { segments: Segment[]; me: string; onAgree: () => void }) {
  const [holding, setHolding] = useState(false);
  const [hint, setHint] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const done = useRef(false);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const start = (e: PointerEvent) => {
    if (e.button !== 0) return;
    done.current = false;
    setHint(false);
    setHolding(true);
    timer.current = setTimeout(() => { timer.current = null; done.current = true; setHolding(false); onAgree(); }, HOLD_MS);
  };
  const stop = () => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
    if (!done.current) setHint(true);
  };
  return (
    <>
      <button
        type="button"
        class={`agree-hold${holding ? " holding" : ""}`}
        onPointerDown={start}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onContextMenu={(e) => e.preventDefault()}
        onClick={(e) => { if (e.detail === 0) onAgree(); }}
        aria-describedby="agree-how"
      >
        <Segments segments={segments} holding={holding} me={me} />
        <span class="agree-hold-words"><Icon name="hand" size={14} />{holding ? "Keep holding" : "Hold to agree"}</span>
      </button>
      <span id="agree-how" class="agree-how muted" aria-live="polite">{hint ? "Hold the button until it fills to agree." : ""}</span>
    </>
  );
}

export interface AgreeBarProps {
  card: Card;
  by: Person;
  agreed: Person[];
  here: Person[];
  me: Person;
  /** Whether this person can agree (the board is not read only). */
  canAgree: boolean;
  /** Whether this person runs the session: Decide and Take it off the table are theirs. */
  canRun: boolean;
  onAgree: () => void;
  onWithdraw: () => void;
  onDecide: () => void;
  onDrop: () => void;
}

/** The card on the table: what it says, the room's agreement, and what can be done next. */
export function AgreeBar({ card, by, agreed, here, me, canAgree, canRun, onAgree, onWithdraw, onDecide, onDrop }: AgreeBarProps) {
  const segments = segmentsOf(here, agreed);
  const mine = agreed.some((p) => p.id === me.id);
  const all = everyoneAgrees(here, agreed);
  const count = agreeText(here, agreed);
  return (
    <section class={`agree-bar${all ? " all" : ""}`} aria-label="Agree together">
      <div class="agree-head">
        <span class="agree-mark" aria-hidden="true"><Icon name="flag" size={14} /></span>
        <span class="agree-words">
          <span class="agree-label muted">On the table · put there by {by.name}</span>
          <strong class="agree-card">{oneLine(card.text, 140)}</strong>
        </span>
      </div>
      <div class="agree-row">
        {canAgree && !mine
          ? <HoldToAgree segments={segments} me={me.id} onAgree={onAgree} />
          : (
            <span class="agree-meter" role="img" aria-label={count}>
              <Segments segments={segments} holding={false} me={me.id} />
              {mine && <span class="agree-hold-words"><Icon name="check" size={14} />You agree</span>}
            </span>
          )}
      </div>
      <div class="agree-foot">
        <span class="agree-count" aria-live="polite">{count}</span>
        <span class="grow" />
        {canAgree && mine && <Button size="sm" kind="ghost" onClick={onWithdraw}>Take it back</Button>}
        {canRun && <Button size="sm" kind="ghost" onClick={onDrop}>Take it off the table</Button>}
        {canRun && <Button size="sm" kind={all ? "primary" : "ghost"} icon="check" disabled={agreed.length === 0} onClick={onDecide}>{all ? "Decide" : "Decide now"}</Button>}
      </div>
    </section>
  );
}

/** A decided card's mark: who agreed, and every name on hover and for a screen reader. */
export function SealMark({ sealed }: { sealed: Sealed }) {
  return (
    <span class="seal-mark" title={sealNames(sealed.with)}>
      <Icon name="check" size={12} />
      <span class="sr-only">{sealNames(sealed.with)}</span>
      <span aria-hidden="true">{sealText(sealed.with)}</span>
    </span>
  );
}
