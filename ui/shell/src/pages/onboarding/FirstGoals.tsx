// "What do you want to do first?": the goals on the last step of setup (@mini/types startGoals.ts). A plain list of buttons,
// about six in sight and the rest behind one more press. Pressing one is the whole choice: Done opens it once its apps are in.
import "./firstGoals.css";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { GOALS_IN_SIGHT, type StartGoal } from "@mini/types";
import { Icon, Spinner } from "@mini/kit";
import { moveChoice } from "./logic";

export function FirstGoals({ goals, art, chosen, waitingFor, onPick, onLook }: {
  goals: StartGoal[];
  /** The picture of an app, by id. */
  art: (appId: string) => ComponentChildren;
  /** The goal that was picked and is waiting for its apps. */
  chosen?: string;
  /** What it waits for: "Reader and Notes". */
  waitingFor?: string;
  onPick: (g: StartGoal) => void;
  /** The goal in hand (focus or pointer), for the picture beside the list. */
  onLook: (g: StartGoal) => void;
}) {
  const [all, setAll] = useState(false);
  const [at, setAt] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const shown = all ? goals : goals.slice(0, GOALS_IN_SIGHT);
  const more = goals.length - shown.length;
  const count = shown.length + (more ? 1 : 0);
  // The step gives its focus to the first goal, so the arrow keys and Enter work at once. Never taken from somewhere else.
  useEffect(() => {
    const a = document.activeElement;
    if (!a || a === document.body || a.matches(".onb-step")) refs.current[0]?.focus({ preventScroll: true });
  }, []);
  const opened = useRef(false);
  useEffect(() => { if (all && opened.current) { opened.current = false; refs.current[GOALS_IN_SIGHT]?.focus(); } }, [all]);
  const look = (i: number) => { setAt(i); const g = shown[i]; if (g) onLook(g); };
  const onKey = (e: KeyboardEvent, i: number) => {
    // A held Enter from the button before must not choose for the person.
    if ((e.key === "Enter" || e.key === " ") && e.repeat) { e.preventDefault(); return; }
    const n = moveChoice(e.key, i, count);
    if (n === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    refs.current[n]?.focus();
  };
  return (
    <ul class="onb-goals" aria-label="What do you want to do first" data-onb-goals>
      {shown.map((g, i) => {
        const on = chosen === g.id;
        return (
          <li key={g.id}>
            <button type="button" class={`onb-goal onb-press${on ? " on" : ""}`} ref={(el) => { refs.current[i] = el; }} data-goal={g.id} data-onb-primary={i === at ? "" : undefined} aria-busy={on || undefined}
              onClick={() => onPick(g)} onFocus={() => look(i)} onPointerEnter={() => onLook(g)} onKeyDown={(e) => onKey(e as unknown as KeyboardEvent, i)}>
              <span class="onb-goal-art" aria-hidden="true" data-n={g.open.length}>{g.open.map((o) => <span key={o.app}>{art(o.app)}</span>)}</span>
              <span class="onb-goal-tx"><b>{g.title}</b><span>{on && waitingFor ? `Getting ${waitingFor} ready…` : g.sub}</span></span>
              <span class="onb-goal-go" aria-hidden="true">{on ? <Spinner size={14} /> : <Icon name="right" size={14} />}</span>
            </button>
          </li>
        );
      })}
      {more > 0 && (
        <li>
          <button type="button" class="onb-goal more onb-press" ref={(el) => { refs.current[shown.length] = el; }} data-goals-more onKeyDown={(e) => onKey(e as unknown as KeyboardEvent, shown.length)}
            onClick={() => { opened.current = true; setAll(true); }}>
            <span class="onb-goal-art" aria-hidden="true"><Icon name="more" size={16} /></span>
            <span class="onb-goal-tx"><b>More things to do</b></span>
            <span class="onb-goal-go" aria-hidden="true"><Icon name="down" size={14} /></span>
          </button>
        </li>
      )}
    </ul>
  );
}
