// The person's exercises, and one of them over time.
import { Button, Dialog, EmptyPanel, Field, KindTile, ListRow, pictureOf, Segmented, Skeleton, useListMotion, Waiting } from "@mini/kit";
import { WORKOUT } from "./workoutPicture";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { call, type Desk, isGone, messageOf } from "./api";
import { Chart } from "./Chart";
import { dayInWords, dayTitle } from "./days";
import { NAME_MAX, pickFrom } from "./exercises";
import { charts } from "./history";
import { More, NotRead, Top, useEscape, Words } from "./parts";
import { moveRows } from "@mini/kit/src/rowStops";
import { counted, KIND_WORDS } from "./sets";
import type { HistoryOut } from "./worker";

/** From this many exercises on, there is a search box. */
const SEARCH_FROM = 9;
/** Times shown at first; a button shows more. */
const TIMES = 25;

export function ExercisesTab({ desk }: { desk: Desk }) {
  const [text, setText] = useState(""), box = useRef<HTMLDivElement>(null), all = desk.exercises, days = new Map(all.map((e) => [e.id, e.last]));
  const shown = useMemo(() => pickFrom(all, text).own, [all, text]);
  useListMotion(box, shown.map((e) => e.id), { view: text });
  if (!all.length) return <EmptyPanel level={2} icon="chart" title="No exercises yet" body="Each exercise you write down shows here, with every time you did it." />;
  return (
    <div class="tab" ref={box}>
      {all.length >= SEARCH_FROM && <Field icon="search" ariaLabel="Find an exercise" placeholder="Find an exercise" value={text} onInput={setText} />}
      <p class="sr-only" role="status">{text.trim() && shown.length ? `${counted(shown.length, "exercise")} found` : ""}</p>
      {shown.length === 0 && <EmptyPanel size="compact" icon="search" announce title={`No exercise of yours fits “${text.trim()}”`} />}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="rows mini-home-list" onKeyDown={moveRows}>
        {shown.map((e) => { const day = days.get(e.id); return <li key={e.id} data-exercise={e.id} data-flip-key={e.id}><ListRow wrap lead={<KindTile {...pictureOf(e.name, WORKOUT)} />} data-col="open" title={<Words>{e.name}</Words>} sub={day ? dayTitle(day, desk.today) : "Not done yet"} onClick={() => desk.openExercise(e.id)} /></li>; })}
      </ul>
    </div>
  );
}

export function ExercisePage({ desk, id, stamp, onBack }: { desk: Desk; id: string; stamp: number; onBack: () => void }) {
  const [data, setData] = useState<HistoryOut | null>(null), [error, setError] = useState(""), [gone, setGone] = useState(false), [open, setOpen] = useState<"rename" | "delete" | null>(null), [most, setMost] = useState(TIMES), [view, setView] = useState("");
  useEffect(() => { call("workouts.exercise.history.v1", { id, limit: 2000 }).then((r) => { setData(r); setError(""); }, (e) => { setData(null); setGone(isGone(e)); setError(messageOf(e)); }); }, [id, stamp]);
  useEscape(onBack);
  const drawn = useMemo(() => (data ? charts(data.exercise.id, data.exercise.kind, data.entries, desk.units) : []), [data, desk.units.weight, desk.units.distance]);
  const back = { label: "Back", go: onBack }, name = data?.exercise.name ?? desk.exercises.find((e) => e.id === id)?.name ?? "Exercise", chart = drawn.find((c) => c.id === view) ?? drawn[0];
  if (!data) return <><Top title={name} back={back} />{error ? <NotRead error={error} retry={gone ? undefined : () => void desk.refresh()} /> : <Waiting class="waiting" aria-busy="true"><Skeleton width="40%" height={20} /><Skeleton height={148} /></Waiting>}</>;
  const remove = async (): Promise<void> => {
    setOpen(null);
    try { const r = await call("workouts.exercise.delete.v1", { id }); onBack(); desk.tell(r.message, r.undo); await desk.refresh(); } catch (e) { desk.fail(e); }
  };
  return (
    <>
      <Top title={name} sub={data.count ? `In ${counted(data.count, "workout")}` : KIND_WORDS[data.exercise.kind]} back={back}>
        <More label={`More for ${name}`} items={[{ label: "Rename", icon: "edit", onSelect: () => setOpen("rename") }, { label: "Delete exercise", icon: "trash", danger: true, onSelect: () => (data.count ? setOpen("delete") : void remove()) }]} />
      </Top>
      {!data.count && <EmptyPanel size="compact" icon="chart" title="Not in any workout yet" body="Once you write it down, every time you did it shows here." />}
      {data.best.length > 0 && <dl class="best">{data.best.map((b) => <div key={b.label}><dt>{b.label}</dt><dd><b class="num">{b.text}</b> <span class="muted num">{[b.detail, dayInWords(b.date, desk.today)].filter(Boolean).join(" · ")}</span></dd></div>)}</dl>}
      {chart && (
        <section class="over-time" aria-label="Over time">
          {drawn.length > 1 && <Segmented kind="choice" label="What the line shows" value={chart.id} onChange={setView} items={drawn.map((c) => ({ value: c.id as string, label: c.label }))} />}
          <Chart key={chart.id} plain={drawn.length > 1} data={chart} name={name} today={desk.today} />
        </section>
      )}
      {data.count > 0 && (
        <section class="week">
          <h2>Every time</h2>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="rows mini-home-list" onKeyDown={moveRows}>
            {data.entries.slice(0, most).map((e) => <li key={e.workout}><ListRow data-col="open" title={<span class="num">{e.text}</span>} sub={dayTitle(e.date, desk.today)} onClick={() => desk.openWorkout(e.workout)} /></li>)}
          </ul>
          {data.entries.length > most && <div><Button onClick={() => setMost(most * 4)}>{`Show ${Math.min(most * 3, data.entries.length - most)} more`}</Button></div>}
        </section>
      )}
      {open === "rename" && <RenameDialog desk={desk} id={id} name={name} onClose={() => setOpen(null)} />}
      {open === "delete" && (
        <Dialog title={`Delete ${name}?`} sub={`Its sets go too, from ${counted(data.count, "workout")}. You can undo this right after.`} width={380} onClose={() => setOpen(null)}
          footer={<><Button onClick={() => setOpen(null)}>Cancel</Button><Button kind="danger" onClick={() => void remove()}>Delete exercise</Button></>} />
      )}
    </>
  );
}

function RenameDialog({ desk, id, name: was, onClose }: { desk: Desk; id: string; name: string; onClose: () => void }) {
  const [name, setName] = useState(was), [error, setError] = useState("");
  const save = async (): Promise<void> => {
    try { const r = await call("workouts.exercise.save.v1", { id, name }); onClose(); desk.tell(r.message, r.undo); await desk.refresh(); } catch (e) { setError(messageOf(e)); }
  };
  return (
    <Dialog title="Rename exercise" sub="Workouts and plans show the new name too." width={360} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => void save()}>Rename</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}><Field label="Name" value={name} error={error} onInput={(v) => { setError(""); setName(v.slice(0, NAME_MAX)); }} autoFocus /></form>
    </Dialog>
  );
}
