// What the work measures, above the canvas and always in sight: a dial for each target with its line towards the goal, and the signs.
import { NumberField, Pill } from "@mini/kit";
import { useState } from "preact/hooks";
import { points, withGoal } from "../../../core/harness/deck";
import { STANDS, type Seen } from "../../../core/harness/glance";
import { valueIn } from "../../../core/harness/indicators";
import { median, sayNumber, standOf } from "../../../core/harness/numbers";
import type { Target, Tone, WorkSpec, WorkState } from "../../../core/harness/types";

import { focusIn } from "./Rail";

export const PILL: Readonly<Record<Tone, "ok" | "warn" | "danger" | "neutral">> = { ok: "ok", warn: "warn", bad: "danger", none: "neutral" };
const W = 136, H = 60, PAD = 8;

/** Every run as a dot, the middles joined, and the goal as a line. The words beside it say the same. */
function Curve({ t, goal }: { t: Target; goal?: number }) {
  const at = points(t);
  if (!at.length) return <svg class="dk-curve" width={W} height={H} aria-hidden="true"><line x1={PAD} x2={W - PAD} y1={H / 2} y2={H / 2} class="dk-goal" /></svg>;
  const all = [...at.flatMap((p) => p.values), ...(goal !== undefined ? [goal] : [])], lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || Math.abs(hi) || 1;
  const x = (i: number) => (at.length === 1 ? W / 3 : PAD + (i * (W - 2 * PAD)) / (at.length - 1)), y = (v: number) => H - PAD - ((v - lo) / span) * (H - 2 * PAD);
  const mid = at.map((p, i) => [x(i), y(median(p.values)!)] as const), last = mid.at(-1)!;
  return (
    <svg class="dk-curve" width={W} height={H} aria-hidden="true">
      {goal !== undefined && <line x1={0} x2={W} y1={y(goal)} y2={y(goal)} class="dk-goal" />}
      {at.map((p, i) => p.values.map((v, k) => <circle key={`${i}:${k}`} cx={x(i)} cy={y(v)} r={2} class="dk-run"><title>{`${p.label}: ${sayNumber(v, t.unit)}`}</title></circle>))}
      <polyline points={mid.map((p) => p.join(",")).join(" ")} class="dk-line" />
      <circle cx={last[0]} cy={last[1]} r={4} class="dk-last" />
    </svg>
  );
}

function Dial({ t, onGoal }: { t: Target; onGoal?: (to: number) => void }) {
  const s = standOf(t), stand = STANDS[s.standing], [editing, setEditing] = useState(false), [goal, setGoal] = useState<number | null>(t.goal ?? null);
  const big = s.now ?? s.before, can = onGoal && t.goal !== undefined && withGoal(t.text, t.goal, t.goal) !== undefined;
  const keep = () => { setEditing(false); if (goal !== null && goal !== t.goal) onGoal!(goal); };
  return (
    <section class="dk-dial" aria-label={t.label}>
      <div class="dk-dial-words">
        <div class="dk-cap">{t.text}</div>
        <div class="dk-big">{big === undefined ? <span class="muted">Not yet</span> : sayNumber(big, t.unit)}</div>
        <div class="dk-small">
          <Pill kind={PILL[stand.tone]}>{stand.word}</Pill>
          {s.now !== undefined && s.before !== undefined && <span class="muted">was {sayNumber(s.before, t.unit)}</span>}
          {(s.now ?? s.before) !== undefined && !s.measured && <span class="dk-warn" title="No step shows this number: the Agent says so">No proof</span>}
        </div>
      </div>
      <div class="dk-dial-side">
        <Curve t={t} goal={s.goal} />
        {editing ? (
          <form ref={focusIn} class="dk-goal-form" onSubmit={(e) => { e.preventDefault(); keep(); }} onFocusOut={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) keep(); }}>
            <NumberField ariaLabel={`Goal for ${t.label}`} value={goal} onInput={setGoal} steppers {...(t.unit ? { unit: t.unit } : {})} />
          </form>
        ) : s.goal !== undefined && (can ? <button type="button" class="dk-goal-btn" onClick={() => { setGoal(t.goal!); setEditing(true); }} aria-label={`Change the goal for ${t.label}, now ${sayNumber(s.goal, t.unit)}`}>Goal {sayNumber(s.goal, t.unit)}</button> : <span class="muted dk-small">Goal {sayNumber(s.goal, t.unit)}</span>)}
      </div>
    </section>
  );
}

export function Instruments({ spec, w, seen, begun, onGoal }: { spec: WorkSpec; w: WorkState; seen: readonly Seen[]; begun: boolean; onGoal: (t: Target, to: number) => void }) {
  const goals = spec.fill.find((f) => f.role === "target"), signs = seen.filter((x) => x.i.id !== "targets" || !w.targets.length), byHand = spec.fill.some((f) => f.role === "target" && !w.by?.[f.id]);
  return (
    <div class="dk-strip" role="group" aria-label="How it goes">
      {w.targets.map((t) => <Dial key={t.id} t={t} {...(byHand ? { onGoal: (to: number) => onGoal(t, to) } : {})} />)}
      {!w.targets.length && goals && <section class="dk-dial dk-none"><div><div class="dk-cap">{goals.label}</div><p>{begun ? "None was set, so there is no dial." : goals.ask?.text ?? "Say what to reach, and it is measured here."}</p></div></section>}
      <section class="dk-signs" aria-label="Signs">
        {signs.map(({ i, sign }) => { const v = valueIn(i, sign.value)!; return <div key={i.id} class="dk-sign" title={sign.why}><span class="dk-sign-dot" data-tone={v.tone} aria-hidden="true" /><span class="muted">{i.label}</span><b>{v.label}</b></div>; })}
      </section>
    </div>
  );
}
