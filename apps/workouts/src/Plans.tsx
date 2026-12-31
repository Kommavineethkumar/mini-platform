// Plans: a name and its exercises, in order. Sets and reps may stay open; then the last time counts.
import { BusyButton, Button, Chip, EmptyPanel, ErrorNote, Field, Icon, IconButton, KindTile, ListRow, useKeepFocus, useListMotion, useUnsaved } from "@mini/kit";
import { dumbbellGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { PlanOut } from "./answers";
import { call, changedIn, type Desk, messageOf } from "./api";
import { COMMON, type Exercise, nameKey, STARTERS } from "./exercises";
import { LeaveDialog, More, Top, useEscape, useLinkable, Words } from "./parts";
import { PickExercise } from "./PickExercise";
import { moveRows } from "@mini/kit/src/rowStops";
import { type AnyDistance, clock, readNumber, readTime, type SetVals, shownIn, bareTime } from "./sets";
import { toSchedule } from "./toSchedule";
import { metresFor, SETS_MAX, type Target, TITLE_MAX } from "./workout";

/** A plan to write: a new one, perhaps with something in it already, or one to change. */
export interface PlanDraft { id?: string; name: string; exercises: (Exercise & Target)[] }

export function PlansTab({ desk, plans, onEdit }: { desk: Desk; plans: readonly PlanOut[]; onEdit: (p: PlanDraft) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useListMotion(box, plans.map((p) => p.id));
  const run = (work: Promise<{ message: string; undo?: Parameters<Desk["tell"]>[1] }>): void => { work.then((r) => { desk.tell(r.message, r.undo); return desk.refresh(); }).catch(desk.fail); };
  const add = (id: string): void => { const s = STARTERS.find((x) => x.id === id); if (s) run(call("workouts.plan.save.v1", { name: s.name, exercises: s.exercises.map((x) => ({ id: x })) })); };
  const move = (i: number, by: number): void => {
    const ids = plans.map((p) => p.id), a = ids[i], b = ids[i + by];
    if (!a || !b) return;
    ids[i] = b; ids[i + by] = a;
    call("workouts.plan.order.v1", { ids }).then(() => { desk.say(`${plans[i]?.name} moved ${by < 0 ? "up" : "down"}.`); return desk.refresh(); }).catch(desk.fail);
  };
  const again = (p: PlanOut): void => {
    const names = new Set(plans.map((x) => nameKey(x.name)));
    let n = 2;
    while (names.has(nameKey(`${p.name} ${n}`))) n++;
    run(call("workouts.plan.save.v1", { name: `${p.name.slice(0, TITLE_MAX - 4)} ${n}`, exercises: p.exercises.map(({ id, sets, each }) => ({ id, sets, each })) }));
  };
  const blank: PlanDraft = { name: "", exercises: [] };
  if (!plans.length) {
    return (
      <EmptyPanel level={2} icon="list" title="Plan what you do often" body="A plan is a list of exercises. Start a workout from it, and last time's sets stand beside each one." action={{ label: "New plan", onClick: () => onEdit(blank) }}>
        <div class="first"><p class="muted">Or add one of these and change it to fit you.</p><div class="starters">{STARTERS.map((s) => <Chip key={s.id} title={s.exercises.map((x) => COMMON.find((c) => c.id === x)?.name).join(", ")} onClick={() => add(s.id)}>{s.name}</Chip>)}</div></div>
      </EmptyPanel>
    );
  }
  return (
    <div class="tab" ref={box}>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="rows mini-home-list plans" onKeyDown={moveRows}>
        {plans.map((p, i) => (
          <li key={p.id} data-plan={p.id} data-flip-key={p.id}>
            <ListRow wrap lead={<KindTile glyph={dumbbellGlyph} tone="orange" />} data-col="open" title={<Words>{p.name}</Words>} sub={p.text || "No exercises yet"} aria-label={`${p.name}: ${p.text || "no exercises yet"}. Edit`} onClick={() => onEdit(p)}
              actions={<>
                {!desk.busy && <span data-col="start"><Button size="sm" label={`Start ${p.name}`} onClick={() => desk.start({ plan: p.id })}>Start</Button></span>}
                <span data-col="more"><More label={`More for ${p.name}`} items={[
                  { label: "Edit", icon: "edit", onSelect: () => onEdit(p) }, { label: "Duplicate", icon: "copy", onSelect: () => again(p) },
                  { label: "Put it in Schedule", icon: "cal", onSelect: () => { toSchedule(p).catch(desk.fail); } },
                  ...(i > 0 ? [{ label: "Move up", icon: "up" as const, onSelect: () => move(i, -1) }] : []), ...(i < plans.length - 1 ? [{ label: "Move down", icon: "down" as const, onSelect: () => move(i, 1) }] : []),
                  { label: "Delete", icon: "trash", danger: true, onSelect: () => run(call("workouts.plan.delete.v1", { id: p.id })) },
                ]} /></span>
              </>} />
          </li>
        ))}
      </ul>
      <div><Button icon="plus" onClick={() => onEdit(blank)}>New plan</Button></div>
    </div>
  );
}

/** The fields of a row as text, so that a half-typed time stays as it is. */
interface Row { key: number; e: Exercise; sets: string; each: string; metres: boolean; /** What the plan held, and how that was written: 5 km shown in miles is still 5 km while nobody types over it. */ was?: { text: string; each: SetVals } }
let keys = 0;

export function PlanForm({ desk, plan, onSaved, onBack }: { desk: Desk; plan: PlanDraft; onSaved: () => void; onBack: () => void }) {
  const first = useMemo(() => ({ name: plan.name, rows: plan.exercises.map(({ sets, each, ...e }): Row => { const text = written(e, each, desk); return { key: ++keys, e, sets: sets ? String(sets) : "", each: text, metres: metresFor(e.id, each ? [each] : []), ...(each ? { was: { text, each } } : {}) }; }) }), []);
  const [form, setForm] = useState(first), [picking, setPicking] = useState(false), [busy, setBusy] = useState(false), [leaving, setLeaving] = useState(false), [problem, setProblem] = useState<{ name?: string; row?: number; /** Which box of the row. */ box?: "sets" | "each"; text?: string }>({});
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box);
  useListMotion(box, form.rows.map((r) => String(r.key)));
  const leave = (): void => { if (form !== first) setLeaving(true); else onBack(); };
  // A plan that is only looked at, as when an event in Schedule led here, can be started from here.
  const canStart = !!plan.id && form === first && !desk.busy;
  useEscape(leave);
  useUnsaved(form !== first);
  useLinkable(plan.id, plan.name);
  useEffect(() => { desk.typing(form !== first); return () => desk.typing(false); }, [form !== first]);
  useEffect(() => { if (!plan.id) box.current?.querySelector("input")?.focus(); }, []);
  const rows = (to: (r: Row[]) => Row[]): void => { setProblem({}); setForm((f) => ({ ...f, rows: to(f.rows) })); };
  const set = (key: number, part: Partial<Row>): void => rows((l) => l.map((r) => (r.key === key ? { ...r, ...part } : r)));
  const move = (i: number, by: -1 | 1): void => {
    const row = form.rows[i];
    rows((l) => { const next = [...l], a = next[i], b = next[i + by]; if (a && b) { next[i] = b; next[i + by] = a; } return next; });
    if (row) desk.say(`${row.e.name}, now ${i + by + 1} of ${form.rows.length}.`);
  };

  const takeOut = (i: number, row: Row): void => {
    rows((l) => l.filter((x) => x.key !== row.key));
    desk.tell(`${row.e.name} taken out.`, () => rows((l) => (l.some((x) => x.key === row.key) ? l : [...l.slice(0, i), row, ...l.slice(i)])));
  };

  async function save(): Promise<void> {
    if (!form.name.trim()) { setProblem({ name: "Give the plan a name, like Upper body." }); box.current?.querySelector("input")?.focus(); return; }
    const exercises: { id: string; sets?: number; each?: SetVals }[] = [];
    for (const r of form.rows) {
      const got = readRow(r, desk);
      if ("wrong" in got) { setProblem({ row: r.key, box: got.wrong, text: got.text }); box.current?.querySelector<HTMLElement>(`[data-row="${r.key}"] [data-box="${got.wrong}"]`)?.focus(); return; }
      exercises.push({ id: r.e.id, ...got });
    }
    setBusy(true);
    try {
      const r = await call("workouts.plan.save.v1", plan.id ? { id: plan.id, ...changedIn({ name: plan.name, exercises: plan.exercises.map(({ id, sets, each }) => ({ id, sets, each })) }, { name: form.name, exercises }) } : { name: form.name, exercises });
      await desk.refresh();
      onSaved();
      desk.tell(r.message, r.undo);
    } catch (e) { setBusy(false); setProblem({ text: messageOf(e) }); }
  }

  return (
    <>
      <Top title={plan.id ? "Edit plan" : "New plan"} back={{ label: "Back without saving", go: leave }} focus={!!plan.id}>
        {canStart && <Button kind="primary" label={`Start ${plan.name}`} onClick={() => desk.start({ plan: plan.id })}>Start</Button>}
        <BusyButton kind={canStart ? undefined : "primary"} busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save plan</BusyButton>
      </Top>
      <div ref={box} class="plan-form">
        {!problem.row && <ErrorNote error={problem.text} />}
        <Field label="Name" value={form.name} placeholder="For example, Upper body" error={problem.name} onInput={(name) => { setProblem({}); setForm((f) => ({ ...f, name: name.slice(0, TITLE_MAX) })); }} />
        <section class="week">
          <h2>Exercises</h2>
          {form.rows.length > 0 && <p class="muted small">Sets and reps can stay empty. Your last time then counts.</p>}
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="plan-rows">
            {form.rows.map((r, i) => {
              const { e } = r, label = e.kind === "time" ? "Time" : e.kind === "distance" ? `Distance (${r.metres ? "m" : desk.units.distance})` : "Reps";
              const marks = (at: "sets" | "each") => ({ "data-box": at, ...(problem.row === r.key && problem.box === at ? { "aria-invalid": true, "aria-describedby": "plan-problem" } : {}) });
              return (
                <li key={r.key} data-row={r.key} data-flip-key={String(r.key)}>
                  <span class="plan-name"><Words>{e.name}</Words></span>
                  <span class="plan-fields">
                    {e.kind !== "distance" && <><input class="inp num" inputMode="numeric" autocomplete="off" {...marks("sets")} aria-label={`Sets of ${e.name}`} placeholder="Sets" value={r.sets} onInput={(x) => set(r.key, { sets: x.currentTarget.value })} /><span aria-hidden="true" class="muted">×</span></>}
                    <input class="inp num" inputMode={e.kind === "time" ? "text" : "decimal"} autocomplete="off" {...marks("each")} aria-label={`${label} of ${e.name}`} placeholder={label} value={r.each} onInput={(x) => set(r.key, { each: x.currentTarget.value })} />
                  </span>
                  <span class="plan-acts">
                    <IconButton icon="up" label={`Move ${e.name} up`} disabled={i === 0} onClick={() => move(i, -1)} />
                    <IconButton icon="down" label={`Move ${e.name} down`} disabled={i === form.rows.length - 1} onClick={() => move(i, 1)} />
                    <IconButton icon="x" label={`Take out ${e.name}`} onClick={() => takeOut(i, r)} />
                  </span>
                  {problem.row === r.key && <p id="plan-problem" class="problem" role="alert"><Icon name="info" size={14} /> {problem.text}</p>}
                </li>
              );
            })}
          </ul>
          <div><Button icon="plus" haspopup="dialog" onClick={() => setPicking(true)}>Add exercises</Button></div>
        </section>
      </div>
      {picking && <PickExercise desk={desk} stay has={new Set(form.rows.map((r) => r.e.id))} onClose={() => setPicking(false)} onPick={(e) => rows((l) => [...l, { key: ++keys, e, sets: "", each: "", metres: metresFor(e.id, []) }])} />}
      {leaving && <LeaveDialog sub="What you wrote in this plan is not saved yet." onStay={() => setLeaving(false)} onLeave={onBack} />}
    </>
  );
}

function written(e: Exercise, each: SetVals | undefined, desk: Desk): string {
  if (!each) return "";
  const s = shownIn(each, desk.units);
  return e.kind === "time" ? clock(s.seconds ?? 0) : String((e.kind === "distance" ? s.distance : s.reps) ?? "");
}
/** The row's target, or which of its boxes cannot be read and why. */
function readRow(r: Row, desk: Desk): Target | { wrong: "sets" | "each"; text: string } {
  const sets = r.sets.trim() ? readNumber(r.sets) : null, out: Target = {}, { kind } = r.e;
  if (r.sets.trim()) { if (!sets || !Number.isInteger(sets) || sets > SETS_MAX) return { wrong: "sets", text: `Sets are a whole number up to ${SETS_MAX}.` }; out.sets = sets; }
  if (!r.each.trim()) return out;
  if (r.each === r.was?.text) return { ...out, each: r.was.each };
  if (kind === "time") { const seconds = readTime(r.each, bareTime(kind)); if (!seconds) return { wrong: "each", text: "Write the time like 45 or 1:30." }; return { ...out, each: { seconds } }; }
  const n = readNumber(r.each), distanceUnit: AnyDistance = r.metres ? "m" : desk.units.distance;
  if (kind === "distance") return n ? { ...out, each: { distance: n, distanceUnit } } : { wrong: "each", text: "Write the distance as a number, like 5." };
  return n && Number.isInteger(n) ? { ...out, each: { reps: n } } : { wrong: "each", text: "Reps are a whole number, like 8." };
}
