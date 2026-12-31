// The workout under way. Every change is saved at once, one after another, so a reload or a closed window loses nothing. When
// another window changed it, this one takes over what is there. A save that fails for any other reason, such as a full disk,
// says so until it goes through, and is made again: a set with its tick on is never one that is quietly gone.
import { Button, Dialog, ErrorNote, IconButton, Select, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { call, type CurrentOut, type Desk, lastMap, messageOf } from "./api";
import { dayInWords } from "./days";
import { Editor } from "./Editor";
import type { Exercise } from "./exercises";
import { usePop } from "./motion";
import { LeaveDialog, More, restsWith, restWords, Top } from "./parts";
import { clock, counted, timeWords } from "./sets";
import { doneItems, type Last, progress, titleOf, type UnderWay } from "./workout";

/** How long until a save that failed is made again by itself. */
const AGAIN_MS = 15_000;
/** A workout that seems longer than this was left open: how long it takes is not said then. */
const LONGEST_MIN = 6 * 60;

/** Whole minutes since `from`, by the clock. */
function useMinutesSince(from: number): number {
  const read = (): number => Math.floor((Date.now() - from) / 60_000), [min, setMin] = useState(read);
  useEffect(() => {
    const look = (): void => setMin(read());
    look();
    const timer = setInterval(look, 20_000), off = mini.on("visibility", (visible) => { if (visible) look(); });
    return () => { clearInterval(timer); off(); };
  }, [from]);
  return min;
}

export function Now({ desk, given, onBack, onFinish, onDiscard, onSettings, onGone }: { desk: Desk; given: CurrentOut & { current: UnderWay }; /** `empty`: nothing was added to it, so it is not kept as a workout under way. */ onBack: (empty: boolean) => void; onFinish: () => Promise<void>; onDiscard: () => Promise<void>; onSettings: () => void; onGone: () => void }) {
  const [work, setWork] = useState(given.current), [begun, setBegun] = useState(0), [busy, setBusy] = useState(false);
  const [exercises, setExercises] = useState<ReadonlyMap<string, Exercise>>(new Map()), [last, setLast] = useState<ReadonlyMap<string, Last>>(new Map());
  /** The exercise whose rest is being chosen. */
  const [resting, setResting] = useState<Exercise | null>(null);
  /** The newest state, what of it is saved, and the save that is running. */
  const now = useRef(work), saved = useRef(work), running = useRef<Promise<boolean> | null>(null);

  /** Why what is on the screen is not saved, as long as it is not. */
  const box = useRef<HTMLDivElement>(null), [unsaved, setUnsaved] = useState(""), [leaving, setLeaving] = useState(false);

  useEffect(() => {
    setExercises((m) => new Map([...m, ...given.exercises.map((e) => [e.id, e] as const)]));
    setLast((m) => new Map([...m, ...lastMap(given.last)]));
    // Something newer came from another window, and nothing of this one is waiting.
    if (given.current.rev > now.current.rev && !running.current) { now.current = saved.current = given.current; setWork(given.current); setUnsaved(""); }
  }, [given]);

  async function save(): Promise<void> {
    while (saved.current !== now.current) {
      const sending = now.current;
      const { rev } = await call("workouts.current.save.v1", { current: sending });
      saved.current = sending;
      // Typed on meanwhile: that goes next, with the number this save got.
      const next = { ...now.current, rev };
      if (now.current === sending) saved.current = next;
      now.current = next;
      setWork(next);
    }
  }
  /** Saves what is not saved yet. False when that did not work: the person was told. */
  function keep(): Promise<boolean> {
    running.current ??= save().then(() => { setUnsaved(""); return true; }, (e) => {
      const { code } = e as { code?: string };
      if (code === "not_found" || code === "conflict") { desk.fail(e); saved.current = now.current; setUnsaved(""); onGone(); }
      else setUnsaved(messageOf(e));
      return false;
    }).then((ok) => { running.current = null; if (ok && saved.current !== now.current) void keep(); return ok; });
    return running.current;
  }
  useEffect(() => {
    if (!unsaved) return;
    desk.typing(true);
    const timer = setInterval(() => void keep(), AGAIN_MS);
    return () => { clearInterval(timer); desk.typing(false); };
  }, [unsaved]);
  const change = (to: (w: UnderWay) => UnderWay): void => { now.current = to(now.current); setWork(now.current); void keep(); };

  const know = async (e: Exercise): Promise<Last | undefined> => {
    setExercises((m) => new Map(m).set(e.id, e));
    const l = lastMap((await call("workouts.last.v1", { exercises: [e.id] })).last).get(e.id);
    if (l) setLast((m) => new Map(m).set(e.id, l));
    void desk.refresh();
    return l;
  };
  const finish = async (sure = false): Promise<void> => {
    if (busy) return;
    const open = doneItems(now.current.items, (ex) => exercises.get(ex)?.kind);
    if (open.begun && open.items.length && !sure) { setBegun(open.begun); return; }
    setBegun(0);
    setBusy(true);
    if (await keep()) await onFinish();
    setBusy(false);
  };
  const leave = (): void => {
    if (unsaved) { void keep().then((ok) => { if (ok) onBack(isEmpty(now.current)); else setLeaving(true); }); return; }
    if (isEmpty(now.current)) void keep().then((ok) => onBack(ok && isEmpty(now.current))); else onBack(false);
  };
  /** The rest after an exercise: its own, or the usual one. */
  const restOf = (ex: string | undefined): number => (ex === undefined ? undefined : exercises.get(ex)?.restSeconds) ?? desk.setup.restSeconds;
  const rested = (ex: string): void => { const s = restOf(ex); if (s || now.current.rest) change(({ rest: _before, ...w }) => (s ? { ...w, rest: { ends: Date.now() + s * 1000, seconds: s, ex } } : w)); };
  /** Another rest for one exercise. The one that runs after it goes by it at once. */
  async function restAfter(e: Exercise, to: number | null): Promise<void> {
    try {
      const r = await call("workouts.exercise.save.v1", { id: e.id, restSeconds: to }), s = to ?? desk.setup.restSeconds;
      setExercises((m) => new Map(m).set(e.id, r.exercise));
      setResting((open) => (open?.id === e.id ? r.exercise : open));
      if (now.current.rest?.ex === e.id) change(({ rest: runs, ...w }) => (runs && s ? { ...w, rest: { ends: runs.ends + (s - runs.seconds) * 1000, seconds: s, ex: e.id } } : w));
      void desk.refresh();
    } catch (err) { setResting(null); desk.fail(err); }
  }
  const rest = work.rest && restOf(work.rest.ex) > 0 ? work.rest : undefined, after = rest?.ex === undefined ? undefined : exercises.get(rest.ex), title = titleOf(work.name, work.items.map((i) => exercises.get(i.ex)?.name ?? "").filter(Boolean)), any = doneItems(work.items, (ex) => exercises.get(ex)?.kind).items.length > 0;
  const minutes = useMinutesSince(work.startedAt), today = work.date === desk.today;
  const sub = [today ? "" : `Written down for ${dayInWords(work.date, desk.today)}`, progress(work.items, (ex) => exercises.get(ex)?.kind), today && work.startedAt && minutes > 0 && minutes <= LONGEST_MIN ? timeWords(minutes * 60) : ""].filter(Boolean).join(" · ");
  // The rest timer comes with the tick that starts it, and fades where it stood when it is stopped.
  useListMotion(box, rest ? ["rest"] : [], { selector: ":scope > .rest" });

  return (
    <div ref={box} class="panel">
      <Top title={title} sub={sub || undefined} back={{ label: "Back to all workouts", go: leave }}>
        <Button kind="primary" disabled={!any || busy} onClick={() => void finish()}>Finish</Button>
        <More label="More for this workout" items={[
          { label: "Units and rest timer", icon: "sliders", onSelect: onSettings },
          { label: "Discard workout", icon: "trash", danger: true, onSelect: () => void keep().then((ok) => (ok ? onDiscard() : undefined)) },
        ]} />
      </Top>
      {unsaved && <div class="unsaved"><ErrorNote error={`Not saved yet. ${unsaved}`} /><Button size="sm" onClick={() => void keep()}>Try again</Button></div>}
      <Editor desk={desk} items={work.items} exercises={exercises} last={last} onKnow={know}
        change={(to) => change((w) => ({ ...w, items: to(w.items) }))} about={work} onAbout={(to) => change((w) => ({ ...w, ...to }))}
        onSet={rested} onRest={setResting} />
      {rest && <Rest rest={rest} band={desk.band} name={after?.name} onChoose={after && (() => setResting(after))} onMore={() => change((w) => (w.rest ? { ...w, rest: { ...w.rest, ends: Math.max(w.rest.ends, Date.now()) + 30_000, seconds: w.rest.seconds + 30 } } : w))} onStop={() => change(({ rest: _over, ...w }) => w)} />}
      {resting && (
        <Dialog title="Rest time" sub={`After a set of ${resting.name}`} width={360} onClose={() => setResting(null)} footer={<Button kind="primary" onClick={() => setResting(null)}>Done</Button>}>
          <Select label="Rest timer" value={resting.restSeconds === undefined ? "" : String(resting.restSeconds)} onChange={(v) => void restAfter(resting, v === "" ? null : Number(v))}
            options={[{ value: "", label: `As usual (${restWords(desk.setup.restSeconds).toLowerCase()})` }, ...restsWith(resting.restSeconds)]} />
        </Dialog>
      )}
      {leaving && <LeaveDialog sub="Your last changes to this workout are not saved yet." onStay={() => setLeaving(false)} onLeave={() => onBack(false)} />}
      {begun > 0 && (
        <Dialog title={`${counted(begun, "set")} ${begun === 1 ? "is" : "are"} not complete`} sub={`Reps or a time ${begun === 1 ? "is" : "are"} missing, so ${begun === 1 ? "it is" : "they are"} left out if you finish now.`} width={380} onClose={() => setBegun(0)}
          footer={<><Button onClick={() => setBegun(0)}>Fill in</Button><Button kind="primary" onClick={() => void finish(true)}>Finish without</Button></>} />
      )}
    </div>
  );
}

const OVER = "Rest is over";
/** Started and left again: no exercise, name or note is in it. */
const isEmpty = (w: UnderWay): boolean => !w.items.length && !w.name.trim() && !w.note.trim();

/** The rest between two sets. It counts from the clock, so it is right again after the pane was hidden or the computer slept. More time, or the next set, goes on in the same place. */
function Rest({ rest, band, name, onChoose, onMore, onStop }: { rest: NonNullable<UnderWay["rest"]>; band: Desk["band"]; /** The exercise it comes after. */ name?: string; onChoose?: () => void; onMore: () => void; onStop: () => void }) {
  const [left, setLeft] = useState(() => Math.ceil((rest.ends - Date.now()) / 1000)), [old] = useState(left <= 0 ? rest.ends : 0), time = useRef<HTMLElement>(null);
  usePop(time, rest.ends);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = (): void => {
      clearTimeout(timer);
      const ms = rest.ends - Date.now();
      setLeft(Math.ceil(ms / 1000));
      if (old !== rest.ends) band(ms > 0 ? `Rest ${clock(Math.ceil(ms / 1000))}` : OVER);
      if (ms > 0) timer = setTimeout(look, (ms % 1000) + 20);
    };
    look();
    const off = mini.on("visibility", (visible) => {
      if (visible) { look(); return; }
      // Nobody sees the seconds: the title says only that there is a rest, and once, when it is over.
      clearTimeout(timer);
      const ms = rest.ends - Date.now();
      if (ms > 0) { band("Resting"); timer = setTimeout(() => band(OVER), ms); }
    });
    return () => { clearTimeout(timer); off(); band(null); };
  }, [rest.ends]);
  // Over before this screen was opened: nobody waits for it any more.
  if (old === rest.ends) return null;
  const over = left <= 0;
  return (
    <section class="rest" aria-label="Rest timer" data-over={over || undefined}>
      <span class="rest-bar" aria-hidden="true"><span style={{ transform: `scaleX(${Math.max(0, Math.min(1, left / rest.seconds))})` }} /></span>
      <p><span class="muted">{over ? OVER : "Rest"}</span>{!over && <b ref={time} class="num" role="timer">{clock(left)}</b>}</p>
      <span class="sr-only" role="status">{over ? OVER : ""}</span>
      {onChoose && <IconButton icon="clock" label={`Rest time after ${name}`} haspopup="dialog" onClick={onChoose} />}
      <Button size="sm" kind="ghost" onClick={onMore}>{over ? "30 s more" : "Add 30 s"}</Button>
      <IconButton icon="x" label={over ? "Close rest timer" : "Stop resting"} onClick={onStop} />
    </section>
  );
}
