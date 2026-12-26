// "By label" in "Where the week went" (labelHours.ts): a bar for each label, against the hours a week the person wants to give it, which
// are set from here.
import { useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field, IconButton } from "@mini/kit";
import { changeLabel, paint, type Label } from "./labels";
import { barOf, goalFrom, goalSaid, goalText, labelWeek, timeSaid } from "./labelHours";
import { LabelDot } from "./LabelViews";
import type { Labels } from "./useLabels";
import type { WeekState, WentArgs } from "./weekWent";

function GoalForm({ label, onSave, onCancel }: { label: Label; onSave: (minutes: number) => Promise<unknown>; onCancel: () => void }) {
  const [text, setText] = useState(goalText(label.goal)), [problem, setProblem] = useState<string | undefined>(), [failure, setFailure] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const at = box.current?.querySelector("input"); at?.focus({ preventScroll: true }); at?.select(); }, []);
  const save = async () => {
    const minutes = goalFrom(text);
    if (minutes === null) { setProblem("Use hours from 0.25 to 168."); return; }
    try { await onSave(minutes); } catch (e) { setFailure(e instanceof Error ? e.message : String(e)); }
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hears Escape from the field in it, as a dialog does
    <div ref={box} class="goal-form" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
      <Field label={`Hours a week for ${label.name}`} value={text} onInput={(v) => { setText(v); setProblem(undefined); setFailure(null); }} onEnter={() => void save()} error={problem} hint={label.goal ? "Leave it empty for no goal" : undefined} width={180} />
      <span class="goal-acts"><Button size="sm" onClick={onCancel}>Cancel</Button><Button size="sm" kind="primary" onClick={() => void save()}>Save</Button></span>
      {failure && <ErrorNote error={failure} />}
    </div>
  );
}

export function LabelWeek({ labels, state, ...of }: Omit<WentArgs, "now"> & { labels: Labels; state: WeekState; until: number }) {
  const { kept } = labels, heading = useId();
  const [setting, setSetting] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null), goTo = useRef<string | null>(null);
  useLayoutEffect(() => {
    const at = goTo.current && list.current?.querySelector<HTMLElement>(`[data-label="${goTo.current}"] button`);
    if (at) { goTo.current = null; at.focus({ preventScroll: true }); }
  });
  const rows = useMemo(() => labelWeek({ ...of, kept }), [of.occurrences, of.week, of.me, of.declined, of.hours, of.until, kept]);
  if (rows.length === 0) return null;
  const most = Math.max(...rows.map((r) => r.ms + r.left)), close = (id: string) => { setSetting(null); goTo.current = id; };
  return (
    <section aria-labelledby={heading}>
      <h3 class="lbl" id={heading}>By label</h3>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul role="list" ref={list} class="label-week">
        {rows.map((t) => {
          const { label } = t, bar = barOf(t, most), stands = goalSaid(t, state);
          return (
            <li key={label?.id ?? "none"} data-label={label?.id} style={paint(label)}>
              <LabelDot label={label} /><span class="went-title">{label?.name ?? "No label"}</span>
              <span class="went-long">{timeSaid(t, state)}</span>
              {label ? <IconButton icon="flag" size={14} label={label.goal ? `Change the weekly goal of ${label.name}` : `Set a weekly goal for ${label.name}`} onClick={() => setSetting(setting === label.id ? null : label.id)} /> : <span class="goal-gap" />}
              <span class={`went-bar${t.goal === null ? "" : " to-goal"}`} aria-hidden="true">
                <span class="went-fill planned" style={{ transform: `scaleX(${bar.planned})` }} /><span class="went-fill" style={{ transform: `scaleX(${bar.done})` }} />
              </span>
              {stands && <span class="goal-said">{stands}</span>}
              {label && setting === label.id && <GoalForm label={label} onCancel={() => close(label.id)} onSave={async (goal) => { await labels.change((k) => changeLabel(k, label.id, { goal })); close(label.id); }} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
