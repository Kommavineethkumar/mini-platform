// Session plan (Labs, hostPlan.ts): the path of steps under the live bar, what the host presses to move the room along,
// and the small dialog where the host lays the steps out.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, IconButton, MenuItem, MenuSep, Popover, Select, useListMotion, useLiveSession } from "@mini/kit";
import { mini, type LiveSession } from "@mini/sdk";
import {
  goTo, laneHint, laneName, movedText, newPlan, pathLabel, planLab, PLAN_LIMITS, planSummary, STEP_MINUTES, stepNameOk,
  stepTimeText, usualSteps, whereOf, withSteps, type Plan, type PlanStep,
} from "./hostPlan";
import { useLanes } from "./lanesHere";
import type { Kind, Person } from "./model";
import { roomNow } from "./roomClock";
import "./SessionPlan.css";

/** Creative's `labsHostPlan` setting, followed live; off when Creative is not hosted. */
export function useHostPlanLab(): boolean {
  const [on, setOn] = useState(() => { try { return planLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(planLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** The lane the plan calls now, for the board to light: null when no step is on or it calls none. */
export function calledLane(plan: Plan | null): string | null {
  if (!plan || plan.now < 0 || plan.now >= plan.steps.length) return null;
  return plan.steps[plan.now]?.lane ?? null;
}

/** The time now, once a second while `on`. */
function useSecond(on: boolean): number {
  const [now, setNow] = useState(() => roomNow());
  useEffect(() => {
    if (!on) return;
    setNow(roomNow());
    const t = setInterval(() => setNow(roomNow()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** What the room hears when the plan moves: said once, never for the plan as it was when the page opened. */
function useMovedSaid(plan: Plan | null): string {
  const seen = useRef<string | null>(null);
  const [said, setSaid] = useState("");
  const key = plan ? `${plan.now}:${plan.since}` : null;
  useEffect(() => {
    const before = seen.current;
    seen.current = key;
    if (before === null || key === null || before === key || !plan) return;
    if (before.split(":")[0] === String(plan.now)) return; // the same step, its steps edited: nothing moved
    setSaid(movedText(plan));
  }, [key]);
  return said;
}

export interface HostPlanProps {
  live: LiveSession;
  plan: Plan | null;
  kind: Kind;
  me: Person;
  /** Write the plan into the session's room (Session keeps the failure line). */
  write: (plan: Plan) => void;
}

/**
 * The plan's path: a thread of steps as long as their minutes, under the live bar. Everyone sees where the session is
 * and how much of the step's time has gone; the host also gets the one button that moves it on, and a menu for the rest.
 * Drawn only while the live session runs.
 */
export function HostPlan({ live, plan, kind, me, write }: HostPlanProps): JSX.Element | null {
  const snap = useLiveSession(live);
  const running = snap?.phase === "live";
  const host = !!snap?.canControl;
  const w = plan ? whereOf(plan, roomNow()) : null;
  const now = useSecond(running && !!w?.step);
  const said = useMovedSaid(running ? plan : null);
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const moreBtn = useRef<HTMLSpanElement>(null);
  // The step that has just begun plays its arrival once (keyed, so a later move plays it again); the one before it fills
  // to the end as it goes. Never for the step the page opened on.
  const lastNow = useRef<number | null>(null);
  const [arrival, setArrival] = useState<string | null>(null);
  const stepKey = plan ? `${plan.now}:${plan.since}` : null;
  useEffect(() => {
    const before = lastNow.current;
    lastNow.current = plan?.now ?? null;
    if (plan && before !== null && before !== plan.now) setArrival(stepKey);
  }, [stepKey]);
  useEffect(() => { if (!host) { setEditing(false); setMenu(null); } }, [host]);

  if (!snap || !running) return null;

  if (!plan) {
    if (!host) return null;
    return (
      <section class="plan-path plan-none" aria-label="Session plan">
        <Button size="sm" icon="list" onClick={() => setEditing(true)}>Plan the steps</Button>
        <span class="muted">Lay the session out in a few steps, then move everyone through them.</span>
        {editing && <PlanEditor kind={kind} steps={usualSteps(kind)} fresh onClose={() => setEditing(false)}
          onSave={(steps) => { setEditing(false); write(newPlan(steps, me, roomNow())); }} />}
      </section>
    );
  }

  const where = whereOf(plan, now);
  const total = plan.steps.reduce((n, s) => n + s.minutes, 0);
  const move = (index: number, from: Plan = plan): void => {
    const next = goTo(from, index, me, roomNow());
    write(next);
    const step = next.steps[next.now];
    // The step's clock is the live session's countdown, so the live bar shows it where it always shows the time left.
    void (step ? live.setTimer(step.minutes, step.name) : live.clearTimer());
  };
  // New steps keep the step on and its clock while it is the same step at the same length; otherwise its clock (and the
  // live bar's countdown) starts again, or stops when the plan has run out of steps.
  const save = (steps: PlanStep[]): void => {
    setEditing(false);
    const next = withSteps(plan, steps, me, roomNow());
    const was = plan.steps[plan.now];
    const step = next.steps[next.now];
    if (step && (next.since !== plan.since || step.minutes !== was?.minutes)) { move(next.now, next); return; }
    write(next);
    if (!step && was) void live.clearTimer();
  };
  const lanes = useLanes(kind);
  const due = where.step !== null && where.over > 0;
  const openMenu = (): void => {
    const r = moreBtn.current?.getBoundingClientRect();
    setMenu(menu ? null : { x: r?.left ?? 8, y: (r?.bottom ?? 8) + 4 });
  };
  const hint = where.step ? laneHint(lanes, where.step.lane) : null;
  const lane = where.step ? laneName(lanes, where.step.lane) : null;

  return (
    <section class={`plan-path${due ? " over" : ""}${where.index >= where.count ? " done" : ""}`} aria-label={pathLabel(plan, now)}>
      <ol class="plan-stones" aria-hidden="true">
        {plan.steps.map((s, i) => {
          const state = i < where.index ? "done" : i === where.index ? "now" : "next";
          const fill = state === "done" ? 1 : state === "now" ? where.share : 0;
          return (
            <li key={i} class="plan-stone" data-state={state}
              style={{ "--grow": Math.max(1, s.minutes), "--fill": fill.toFixed(4) } as JSX.CSSProperties}>
              <span class="plan-rail"><span class="plan-fill" />{state === "now" && arrival === stepKey && <span key={arrival} class="plan-bloom" />}</span>
              <span class="plan-name">
                <span class="plan-mark">{state === "done" ? <Icon name="check" size={10} /> : i + 1}</span>
                <span class="plan-words">{s.name}</span>
              </span>
            </li>
          );
        })}
      </ol>
      <div class="plan-now">
        {where.step ? (
          <p class="plan-say">
            <strong key={where.index} class={arrival === stepKey ? "plan-in" : undefined}>{where.step.name}</strong>
            <span class={`plan-time${due ? " warm" : ""}`}>{stepTimeText(where)}</span>
            {(lane || hint) && <span class="muted plan-hint">{lane ? `${lane}: ` : ""}{hint ?? ""}</span>}
          </p>
        ) : where.index < 0 ? (
          <p class="plan-say"><strong>The plan</strong><span class="muted">{planSummary(plan.steps)}{host ? "" : ". The host starts it."}</span></p>
        ) : (
          <p class="plan-say"><strong>All steps done</strong><span class="muted">{planSummary(plan.steps)} planned · {total} min</span></p>
        )}
        {host && (
          <span class="plan-acts">
            {where.index < 0 ? (
              <Button size="sm" kind="primary" icon="play" onClick={() => move(0)}>{`Start: ${plan.steps[0]?.name ?? ""}`}</Button>
            ) : where.step ? (
              <Button size="sm" kind={due ? "primary" : undefined} class={due ? "plan-due" : undefined} icon="right" onClick={() => move(where.index + 1)}>
                {where.next ? `Next: ${where.next.name}` : "Finish the plan"}
              </Button>
            ) : null}
            <span ref={moreBtn} class="plan-anchor">
              <IconButton icon="more" label="Plan options" haspopup="menu" expanded={menu !== null} onClick={openMenu} />
            </span>
          </span>
        )}
      </div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} label="Plan options" onClose={() => setMenu(null)}>
          <MenuItem icon="edit" onClick={() => { setMenu(null); setEditing(true); }}>Change the steps</MenuItem>
          {where.index > 0 && <MenuItem icon="left" onClick={() => { setMenu(null); move(where.index - 1); }}>Back one step</MenuItem>}
          {where.index >= 0 && (
            <>
              <MenuSep />
              <MenuItem icon="refresh" onClick={() => { setMenu(null); move(-1); }}>Start the plan over</MenuItem>
            </>
          )}
        </Popover>
      )}
      {editing && <PlanEditor kind={kind} steps={plan.steps} onClose={() => setEditing(false)} onSave={save} />}
      <span class="sr-only" role="status">{said}</span>
    </section>
  );
}

const NO_LANE = "none";

/** A step in the editor, known by its own number, so moving a row moves that row and not only the words in it. */
type DraftStep = PlanStep & { row: number };

/** The host lays out the steps: a name, how long, and which lane each one calls. */
function PlanEditor({ kind, steps, fresh = false, onSave, onClose }: {
  kind: Kind; steps: readonly PlanStep[]; fresh?: boolean; onSave: (steps: PlanStep[]) => void; onClose: () => void;
}) {
  const count = useRef(0);
  const asRow = (s: PlanStep): DraftStep => ({ ...s, row: ++count.current });
  const [draft, setDraft] = useState<DraftStep[]>(() => steps.map(asRow));
  const usual = useMemo(() => usualSteps(kind), [kind]);
  const isUsual = JSON.stringify(draft.map(({ row: _, ...s }) => s)) === JSON.stringify(usual);
  const problems = draft.map((s) => (stepNameOk(s.name.trim()) ? null : s.name.trim() === "" ? "Give the step a name." : `Keep it under ${PLAN_LIMITS.name} characters, on one line.`));
  const ok = draft.length > 0 && problems.every((p) => p === null);
  const set = (i: number, patch: Partial<PlanStep>): void => setDraft((d) => d.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const swap = (i: number, j: number): void => {
    if (j < 0 || j >= draft.length) return;
    movedTo.current = { row: j, up: j < i };
    setDraft((d) => {
      const n = [...d];
      [n[i], n[j]] = [n[j] as DraftStep, n[i] as DraftStep];
      return n;
    });
  };
  // The keyboard goes with the step that moved: it stayed on the row, so a second press moved the other step back.
  const rows = useRef<HTMLOListElement>(null), movedTo = useRef<{ row: number; up: boolean } | null>(null);
  useLayoutEffect(() => {
    const m = movedTo.current;
    movedTo.current = null;
    if (!m) return;
    const [up, down] = rows.current?.children[m.row]?.querySelectorAll<HTMLButtonElement>(".plan-row-acts button") ?? [];
    const to = m.up ? [up, down] : [down, up];
    to.find((b) => b && !b.disabled)?.focus();
  }, [draft]);
  // A step that is moved travels past the other, one that is removed fades while the rest close up, and a new one settles in.
  useListMotion(rows, draft.map((s) => String(s.row)));
  const laneOptions = [{ value: NO_LANE, label: "No lane" }, ...useLanes(kind).map((l) => ({ value: l.id, label: l.title }))];
  const minuteOptions = STEP_MINUTES.map((m) => ({ value: String(m), label: `${m} min` }));
  return (
    <Dialog title={fresh ? "Plan the steps" : "Change the steps"} sub={`${planSummary(draft)}. Each step can call a lane of the board, which everyone sees lit while it is on.`}
      width={560} onClose={onClose} class="plan-editor"
      footer={(
        <>
          {!isUsual && <Button kind="ghost" onClick={() => setDraft(usual.map(asRow))}>Use the usual steps</Button>}
          <span class="grow" />
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" disabled={!ok} onClick={() => onSave(draft.map(({ row: _, ...s }) => ({ ...s, name: s.name.trim() })))}>{fresh ? "Save the plan" : "Save"}</Button>
        </>
      )}>
      <ol ref={rows} class="plan-rows">
        {draft.map((s, i) => (
          <li key={s.row} class="plan-row" data-flip-key={s.row}>
            <span class="plan-row-n" aria-hidden="true">{i + 1}</span>
            <span class="plan-row-name">
              <Field ariaLabel={`Step ${i + 1} name`} value={s.name} onInput={(v) => set(i, { name: v })} error={problems[i] ?? undefined} invalid={problems[i] !== null} />
            </span>
            <Select ariaLabel={`Step ${i + 1} length`} value={String(s.minutes)} options={minuteOptions} onChange={(v) => set(i, { minutes: Number(v) })} />
            <Select ariaLabel={`Step ${i + 1} lane`} value={s.lane ?? NO_LANE} options={laneOptions} onChange={(v) => set(i, { lane: v === NO_LANE ? null : v })} />
            <span class="plan-row-acts">
              <IconButton icon="up" label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => swap(i, i - 1)} />
              <IconButton icon="down" label={`Move step ${i + 1} down`} disabled={i === draft.length - 1} onClick={() => swap(i, i + 1)} />
              <IconButton icon="x" label={`Remove step ${i + 1}`} disabled={draft.length === 1} onClick={() => setDraft((d) => d.filter((_, j) => j !== i))} />
            </span>
          </li>
        ))}
      </ol>
      {draft.length < PLAN_LIMITS.steps && (
        <Button kind="ghost" size="sm" icon="plus" onClick={() => setDraft((d) => [...d, asRow({ name: "", minutes: 5, lane: null })])}>Add a step</Button>
      )}
    </Dialog>
  );
}
