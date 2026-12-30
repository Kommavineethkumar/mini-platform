// One workout that is done: what was in it, and correcting it.
import { BusyButton, Button, ListRow, Skeleton, useUnsaved, Waiting } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { WorkoutOut } from "./answers";
import { call, changedIn, type Desk, isGone, lastMap, messageOf } from "./api";
import { dayTitle } from "./days";
import { Editor } from "./Editor";
import type { Exercise } from "./exercises";
import { LeaveDialog, More, NotRead, Top, useEscape, useLinkable, Words } from "./parts";
import { moveRows } from "@mini/kit/src/rowStops";
import { counted, counting } from "./sets";
import { doneItems, type Last, type OpenItem } from "./workout";

/** The workout of the list, or read by its id when it is further back. */
export function useWorkout(id: string, known: WorkoutOut | undefined, stamp: number): { workout?: WorkoutOut; error?: string; gone?: boolean } {
  const [read, setRead] = useState<{ workout?: WorkoutOut; error?: string; gone?: boolean }>({});
  useEffect(() => { if (!known) call("workouts.get.v1", { id }).then((r) => setRead({ workout: r.workout }), (e) => setRead({ error: messageOf(e), gone: isGone(e) })); }, [id, !known, stamp]);
  return known ? { workout: known } : read;
}

export function WorkoutPage({ desk, id, known, stamp, onBack }: { desk: Desk; id: string; known?: WorkoutOut; stamp: number; onBack: () => void }) {
  const { workout: w, error, gone } = useWorkout(id, known, stamp);
  useEscape(onBack);
  useLinkable(w?.id, w?.title);
  const back = { label: "Back", go: onBack };
  if (!w) return <><Top title="Workout" back={back} />{error ? <NotRead error={error} retry={gone ? undefined : () => void desk.refresh()} /> : <Waiting class="waiting" aria-busy="true"><Skeleton width="40%" height={20} /><Skeleton width="70%" /></Waiting>}</>;
  const plan = (): void => {
    call("workouts.plan.save.v1", { name: w.title, exercises: w.exercises.map((e) => ({ id: e.id, ...(counting(e.sets).length > 1 ? { sets: counting(e.sets).length } : {}) })) }).then((r) => { desk.tell(`${r.plan.name} is a plan now.`, r.undo); return desk.refresh(); }).catch(desk.fail);
  };
  return (
    <>
      <Top title={w.title} sub={dayTitle(w.date, desk.today)} back={back}>
        {!desk.busy && <Button icon="play" title="Start a workout with the same exercises" onClick={() => desk.start({ workout: w.id })}>Do it again</Button>}
        <Button icon="edit" onClick={() => desk.edit(w)}>Edit</Button>
        <More label="More for this workout" items={[
          { label: "Save as plan", icon: "list", onSelect: plan },
          { label: "Delete", icon: "trash", danger: true, onSelect: () => desk.remove(w) },
        ]} />
      </Top>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="rows mini-home-list done" onKeyDown={moveRows}>
        {w.exercises.map((e, i) => <li key={i}><ListRow data-col="open" title={<Words>{e.name}</Words>} sub={<span class="num">{e.text}</span>} tip={`See every time you did ${e.name}`} onClick={() => desk.openExercise(e.id)} /></li>)}
      </ul>
      {w.note && <section class="note"><h2>Note</h2><p dir="auto">{w.note}</p></section>}
    </>
  );
}

/** Correcting a workout that is written down: saved with one press, so a slip is only a slip once it is meant. */
export function EditWorkout({ desk, workout: w, onSaved, onBack }: { desk: Desk; workout: WorkoutOut; onSaved: () => void; onBack: () => void }) {
  const first = useMemo(() => ({ items: w.exercises.map((e, i): OpenItem => ({ key: `i${i}`, ex: e.id, sets: e.sets.map((v) => ({ v })) })), name: w.name, date: w.date, note: w.note }), [w.id]);
  const [form, setForm] = useState(first), [busy, setBusy] = useState(false), [leaving, setLeaving] = useState(false);
  const [exercises, setExercises] = useState<ReadonlyMap<string, Exercise>>(() => new Map(w.exercises.map((e) => [e.id, { id: e.id, name: e.name, kind: e.kind }]))), [last, setLast] = useState<ReadonlyMap<string, Last>>(new Map());
  const look = async (ids: string[]): Promise<ReadonlyMap<string, Last>> => { const found = lastMap((await call("workouts.last.v1", { exercises: ids, upTo: form.date, except: w.id })).last); setLast((m) => new Map([...m, ...found])); return found; };
  useEffect(() => { look(w.exercises.map((e) => e.id)).catch(desk.fail); }, []);
  const open = doneItems(form.items, (ex) => exercises.get(ex)?.kind), changed = form !== first;
  const leave = (): void => { if (changed) setLeaving(true); else onBack(); };
  useEscape(leave);
  useUnsaved(changed);
  useLinkable(w.id, w.title);
  useEffect(() => { desk.typing(changed); return () => desk.typing(false); }, [changed]);

  async function save(): Promise<void> {
    if (open.begun) { desk.fail(new Error(`${counted(open.begun, "set")} ${open.begun === 1 ? "has" : "have"} no reps or time yet. Fill ${open.begun === 1 ? "it" : "them"} in, or clear the weight.`)); return; }
    setBusy(true);
    try {
      const r = await call("workouts.update.v1", { id: w.id, ...changedIn(
        { name: w.name, date: w.date, note: w.note, exercises: w.exercises.map((e) => ({ id: e.id, sets: e.sets })) },
        { name: form.name, date: form.date, note: form.note, exercises: open.items.map((i) => ({ id: i.ex, sets: i.sets })) },
      ) });
      await desk.refresh();
      onSaved();
      desk.tell("Workout saved.", r.undo);
    } catch (e) { desk.fail(e); setBusy(false); }
  }
  return (
    <>
      <Top title={`Edit ${w.title}`} sub={dayTitle(form.date, desk.today)} back={{ label: "Back without saving", go: leave }}>
        <BusyButton kind="primary" busy={busy} busyLabel="Saving…" disabled={!open.items.length} onClick={() => void save()}>Save</BusyButton>
      </Top>
      <Editor desk={desk} items={form.items} exercises={exercises} last={last} change={(to) => setForm((f) => ({ ...f, items: to(f.items) }))} about={form} onAbout={(to) => setForm((f) => ({ ...f, ...to }))}
        onKnow={async (e) => { setExercises((m) => new Map(m).set(e.id, e)); return (await look([e.id])).get(e.id); }} />
      {leaving && <LeaveDialog sub="What you changed in this workout is not saved yet." onStay={() => setLeaving(false)} onLeave={onBack} />}
    </>
  );
}
