// The sets of a workout, exercise by exercise: last time's beside today's. The workout under way and an earlier one that is
// corrected are written in the same place.
import { Button, Chip, Disclosure, EmptyPanel, Field, DateField, Icon, TextArea, useKeepFocus, useListMotion } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { Desk } from "./api";
import { dayInWords } from "./days";
import type { Exercise } from "./exercises";
import { usePop } from "./motion";
import { More, restWords, Words } from "./parts";
import { PickExercise } from "./PickExercise";
import { type AnyDistance, bareTime, clock, counting, distanceOf, inDistance, isBlank, isWhole, type Kind, readNumber, readTime, readWeight, REPS_MAX, DISTANCE_MAX, SECONDS_MAX, type SetVals, setsText, setText, shownIn, timeWords, WEIGHT_MAX } from "./sets";
import { StepField } from "./StepField";
import { asWarmUp, besides, filled, firstSets, type Last, metresFor, NOTE_MAX, numberOf, offered, SETS_MAX, type OpenItem, type OpenSet, targetText, TITLE_MAX } from "./workout";

type Change = (items: OpenItem[]) => OpenItem[];

export interface EditorProps {
  desk: Desk;
  items: readonly OpenItem[]; change: (to: Change) => void;
  exercises: ReadonlyMap<string, Exercise>; last: ReadonlyMap<string, Last>;
  /** Makes an exercise known, with its last time. */
  onKnow: (e: Exercise) => Promise<Last | undefined>;
  about: { name: string; date: string; note: string }; onAbout: (to: { name?: string; date?: string; note?: string }) => void;
  /** A set of this exercise has just been written down. */
  onSet?: (ex: string) => void;
  /** Asks how long the rest after an exercise is, where it is timed. */
  onRest?: (e: Exercise) => void;
}

const WEIGHT_STEP = { kg: 2.5, lb: 5 }, DISTANCE_STEP: Record<AnyDistance, number> = { km: 0.5, mi: 0.5, m: 100 };

export function Editor(p: EditorProps) {
  const { desk, items, change, exercises } = p;
  const [picking, setPicking] = useState(false), [swapping, setSwapping] = useState<OpenItem | null>(null), box = useRef<HTMLDivElement>(null), added = useRef<string | null>(null);
  useKeepFocus(box);
  useListMotion(box, items.map((i) => i.key));

  async function add(e: Exercise): Promise<void> {
    setPicking(false);
    const last = await p.onKnow(e), key = `i${Date.now().toString(36)}`;
    added.current = key;
    change((list) => [...list, { key, ex: e.id, sets: firstSets(e.kind, undefined, last) }]);
    // The keyboard goes to the first field of the exercise that was added.
    setTimeout(() => { const card = box.current?.querySelector<HTMLElement>(`[data-key="${key}"]`); card?.scrollIntoView?.({ block: "nearest" }); card?.querySelector<HTMLElement>("input")?.focus(); }, 60);
  }
  const move = (key: string, by: -1 | 1, name: string): void => {
    change((list) => {
      const i = list.findIndex((x) => x.key === key), a = list[i], b = list[i + by];
      if (!a || !b) return list;
      const next = [...list];
      next[i] = b; next[i + by] = a;
      return next;
    });
    desk.say(`${name}, now ${items.findIndex((x) => x.key === key) + by + 1} of ${items.length}.`);
  };
  /** What was going to come next comes last: the machine is taken. */
  const later = (item: OpenItem, name: string): void => {
    const at = items.indexOf(item);
    change((list) => [...list.filter((i) => i.key !== item.key), ...list.filter((i) => i.key === item.key)]);
    desk.tell(`${name} is last now.`, () => change((list) => { const now = list.find((i) => i.key === item.key), rest = list.filter((i) => i.key !== item.key); return now ? [...rest.slice(0, at), now, ...rest.slice(at)] : list; }));
  };
  /** Another exercise in the same place, with as many sets. What was written down of the first one stays, above it. */
  async function swap(item: OpenItem, e: Exercise): Promise<void> {
    setSwapping(null);
    const old = exercises.get(item.ex);
    if (!old || e.id === item.ex) return;
    await p.onKnow(e);
    const done = item.sets.filter((s) => isWhole(old.kind, s.v)), left = item.sets.filter((s) => !done.includes(s)).map((s): OpenSet => ({ v: asWarmUp({}, !!s.v.warmUp) })), key = `i${Date.now().toString(36)}`;
    const fresh: OpenItem = { key, ex: e.id, sets: left.length ? left : [{ v: {} }] };
    change((list) => list.flatMap((x) => (x.key !== item.key ? [x] : done.length ? [{ ...x, sets: done }, fresh] : [fresh])));
    desk.tell(`${e.name} in place of ${old.name}.`, () => change((list) => { const at = list.findIndex((x) => x.key === key), rest = list.filter((x) => x.key !== key); return at < 0 ? list : done.length ? rest.map((x) => (x.key === item.key ? item : x)) : [...rest.slice(0, at), item, ...rest.slice(at)]; }));
    setTimeout(() => { const card = box.current?.querySelector<HTMLElement>(`[data-key="${key}"]`); card?.scrollIntoView?.({ block: "nearest" }); card?.querySelector<HTMLElement>("input")?.focus(); }, 60);
  }
  const remove = (item: OpenItem, name: string): void => {
    const at = items.indexOf(item);
    change((list) => list.filter((i) => i.key !== item.key));
    desk.tell(`${name} taken out.`, () => change((list) => (list.some((i) => i.key === item.key) ? list : [...list.slice(0, at), item, ...list.slice(at)])));
  };
  const used = desk.exercises.filter((e) => e.last).slice(0, 6);
  const { name, date, note } = p.about;

  return (
    <div class="editor" ref={box}>
      {items.length === 0 && (
        <EmptyPanel level={2} size="compact" icon="plus" title="What are you doing first?" body="Add an exercise, then fill in its sets." action={{ label: "Add exercise", onClick: () => setPicking(true) }}>
          {used.length > 0 && <div class="starters">{used.map((e) => <Chip key={e.id} onClick={() => void add(e)}>{e.name}</Chip>)}</div>}
        </EmptyPanel>
      )}
      {items.map((item, i) => {
        const e = exercises.get(item.ex);
        return e && (
          <ExerciseCard key={item.key} desk={desk} item={item} exercise={e} last={p.last.get(item.ex)} onSet={p.onSet && (() => p.onSet?.(item.ex))} onRest={p.onRest && (() => p.onRest?.(e))}
            change={(sets) => change((list) => list.map((x) => (x.key === item.key ? { ...x, sets: sets(x.sets) } : x)))}
            onUp={i > 0 ? () => move(item.key, -1, e.name) : undefined} onDown={i < items.length - 1 ? () => move(item.key, 1, e.name) : undefined} onLater={i < items.length - 2 ? () => later(item, e.name) : undefined} onSwap={() => setSwapping(item)} onRemove={() => remove(item, e.name)} />
        );
      })}
      {items.length > 0 && <div class="editor-add"><Button icon="plus" haspopup="dialog" onClick={() => setPicking(true)}>Add exercise</Button></div>}
      {items.length > 0 && <Disclosure title="Name, day and note" sub={[name, date === desk.today ? "" : dayInWords(date, desk.today), note && "with a note"].filter(Boolean).join(" · ") || undefined}>
        <div class="fields">
          <div class="pair">
            <Field label="Name" value={name} placeholder="For example, Upper body" onInput={(v) => p.onAbout({ name: v.slice(0, TITLE_MAX) })} />
            <DateField label="Day" value={date} max={desk.today} onInput={(v) => { if (v && v <= desk.today) p.onAbout({ date: v }); }} />
          </div>
          <TextArea label="Note" value={note} rows={2} maxLength={NOTE_MAX} onInput={(v) => p.onAbout({ note: v })} />
        </div>
      </Disclosure>}
      {swapping && <PickExercise desk={desk} title={`In place of ${exercises.get(swapping.ex)?.name ?? "it"}`} onPick={(e) => void swap(swapping, e)} onClose={() => setSwapping(null)} />}
      {picking && <PickExercise desk={desk} onPick={(e) => void add(e)} onClose={() => setPicking(false)} />}
    </div>
  );
}

function ExerciseCard({ desk, item, exercise: e, last, change, onSet, onRest, onUp, onDown, onLater, onSwap, onRemove }: {
  desk: Desk; item: OpenItem; exercise: Exercise; last?: Last; change: (to: (sets: OpenSet[]) => OpenSet[]) => void; onSet?: () => void; onRest?: () => void; onUp?: () => void; onDown?: () => void; onLater?: () => void; onSwap: () => void; onRemove: () => void;
}) {
  const { kind } = e, { units } = desk, box = useRef<HTMLElement>(null);
  const list = useRef<HTMLOListElement>(null);
  // Sets have no name of their own and only the last one comes or goes: they are told apart by their place.
  useListMotion(list, item.sets.map((_, i) => String(i)), { selector: ":scope > .set" });
  const plan = targetText(kind, item.target, units), metres = metresFor(e.id, [...item.sets.map((s) => s.v), ...(last?.sets ?? [])]), distance: AnyDistance = metres ? "m" : units.distance;
  const since = last && `Last time, ${dayInWords(last.date, desk.today)}`;
  const heads = kind === "weight" ? [units.weight, "Reps"] : kind === "reps" ? ["Reps"] : kind === "time" ? ["Time"] : [distance, "Time"];
  const set = (i: number, v: SetVals, was?: SetVals): void => change((sets) => sets.map((s, n) => (n === i ? { v, ...(was ? { was } : {}) } : s)));
  const addSet = (): void => {
    change((sets) => [...sets, { v: {} }]);
    setTimeout(() => { const rows = box.current?.querySelectorAll<HTMLElement>(".set"); rows?.[rows.length - 1]?.querySelector("input")?.focus(); }, 0);
  };
  /** One more to get warm with, after those there are. */
  const addWarmUp = (): void => {
    const at = item.sets.filter((s, i) => s.v.warmUp && item.sets.slice(0, i).every((x) => x.v.warmUp)).length;
    change((sets) => [...sets.slice(0, at), { v: { warmUp: true } }, ...sets.slice(at)]);
    setTimeout(() => box.current?.querySelectorAll<HTMLElement>(".set")[at]?.querySelector("input")?.focus(), 0);
  };
  /** An empty set just goes; one with numbers in it can be put back. */
  const takeLast = (): void => {
    const at = item.sets.length - 1, gone = item.sets[at];
    change((sets) => sets.slice(0, -1));
    if (gone && !isBlank(gone.v)) desk.tell(`Set ${at + 1} of ${e.name} taken out.`, () => change((sets) => [...sets.slice(0, at), gone, ...sets.slice(at)]));
  };
  /** From the last field of a set to the next field there is: Enter alone goes through the whole workout. */
  const onward = (from: HTMLElement): void => {
    const all = [...(box.current?.parentElement?.querySelectorAll<HTMLElement>(".set input") ?? [])], next = all[all.indexOf(from) + 1];
    if (next) { next.focus(); next.scrollIntoView?.({ block: "nearest" }); }
  };
  // What counted last time; a day with warm-ups alone is told as it was.
  const lastSets = last && (counting(last.sets).length ? counting(last.sets) : last.sets);
  return (
    <section ref={box} class="ex" data-key={item.key} data-flip-key={item.key} aria-label={e.name}>
      <header class="ex-head">
        <div>
          <h2><Words>{e.name}</Words></h2>
          <p class="muted">{plan && `Plan: ${plan}`}{plan && last && <span class="last-line"> · </span>}{last && <span class="last-line">{`${since}: ${setsText(kind, lastSets ?? [], units)}`}</span>}{!plan && !last && "First time"}</p>
        </div>
        <More label={`More for ${e.name}`} items={[
          { label: "See every time", icon: "history", onSelect: () => desk.openExercise(e.id) },
          ...(onUp ? [{ label: "Move up", icon: "up" as const, onSelect: onUp }] : []),
          ...(onDown ? [{ label: "Move down", icon: "down" as const, onSelect: onDown }] : []),
          ...(onLater ? [{ label: "Do it last", icon: "down" as const, onSelect: onLater }] : []),
          ...(item.sets.length < SETS_MAX ? [{ label: "Add a warm-up set", icon: "plus" as const, onSelect: addWarmUp }] : []),
          ...(onRest ? [{ label: "Rest time…", icon: "clock" as const, ...(e.restSeconds === undefined ? {} : { sub: restWords(e.restSeconds) }), onSelect: onRest }] : []),
          { label: "Swap for another…", icon: "refresh", onSelect: onSwap },
          ...(item.sets.length > 1 ? [{ label: "Take out the last set", icon: "minus" as const, onSelect: takeLast }] : []),
          { label: "Take out exercise", icon: "trash", danger: true, onSelect: onRemove },
        ]} />
      </header>
      <div class="set-heads" data-kind={kind} data-last={last ? "" : undefined} aria-hidden="true"><span /><span class="set-last">{since}</span>{heads.map((h) => <span key={h}>{h}</span>)}<span /></div>
      <ol ref={list}>
        {item.sets.map((s, i) => (
          <SetRow key={i} n={numberOf(item.sets, i)} place={i + 1} name={e.name} kind={kind} set={s} before={besides(item.sets, i, last)} hasLast={!!last} offer={offered(kind, item, i, last)} units={units} distance={distance} onChange={(v, was) => set(i, v, was)} onDone={onSet} onward={onward} />
        ))}
      </ol>
      <Button size="sm" kind="ghost" icon="plus" class="set-add" label={`Add a set of ${e.name}`} onClick={addSet}>Add set</Button>
    </section>
  );
}

function SetRow({ n, place, name, kind, set, before, hasLast, offer, units, distance, onChange, onDone, onward }: {
  /** Its number among the sets that count, and its place among all. */ n: number; place: number; name: string; kind: Kind; set: OpenSet; before?: SetVals; hasLast: boolean; offer: SetVals | null; units: Desk["units"]; distance: AnyDistance;
  onChange: (v: SetVals, was?: SetVals) => void; onDone?: () => void; onward: (from: HTMLElement) => void;
}) {
  // One heading stands over all sets: 5 km among 400 m is 5000 there.
  const shown = (s: SetVals): SetVals => { const to = shownIn(s, units); return to.distance === undefined || to.distanceUnit === distance ? to : { ...to, distance: inDistance(distanceOf(s), distance), distanceUnit: distance }; };
  const v = shown(set.v), from = offer && shown(offer), done = isWhole(kind, set.v), row = useRef<HTMLLIElement>(null), mark = useRef<HTMLSpanElement>(null);
  usePop(mark, done);
  /** What the set holds right now: a press and the field it leaves come before the next drawing. */
  const now = useRef(set);
  now.current = set;
  const send = (to: SetVals, was = now.current.was): void => { now.current = { v: to, ...(was ? { was } : {}) }; onChange(to, was); };
  /** Said once for each set, not at every number typed. */
  const told = useRef(done);
  const settle = (): void => { const whole = isWhole(kind, now.current.v); if (whole && !told.current) onDone?.(); told.current = whole; };
  /** The person left a field: reps typed under an offered weight are reps with that weight. */
  const leave = (): void => {
    const { v: held } = now.current;
    if (kind === "weight" && held.reps !== undefined && held.weight === undefined && offer?.weight !== undefined) send(filled(kind, held, offer));
    settle();
  };
  const put = (part: SetVals): void => {
    const next: SetVals = { ...now.current.v, ...part };
    for (const k of Object.keys(part) as (keyof SetVals)[]) if (part[k] === undefined) delete next[k];
    send(next);
  };
  const tick = (): void => {
    const { v: held } = now.current;
    if (isWhole(kind, held)) send(asWarmUp({}, !!held.warmUp), held);
    else {
      const whole = filled(kind, held, offer);
      if (!isWhole(kind, whole)) { const empty = [...(row.current?.querySelectorAll("input") ?? [])]; (empty.find((f) => !f.value) ?? empty[0])?.focus(); return; }
      send(whole);
    }
    settle();
  };
  const turn = (): void => { const { v: held, was } = now.current; send(asWarmUp(held, !held.warmUp), was); };
  const enter = (last: boolean) => (): void => {
    const at = document.activeElement as HTMLElement;
    if (last && !done && offer) tick();
    onward(at);
  };
  const upTo = (most: number) => (n: number | null): number | null => (n !== null && n > most ? null : n);
  const warm = !!set.v.warmUp, label = warm ? `${name}, warm-up${place > 1 ? ` ${place}` : ""}` : `${name}, set ${n}`, last = before && setText(kind, shownIn(before, units));
  const fields = {
    weight: () => <StepField key="w" label={`${label}, weight in ${units.weight}`} value={v.weight} offer={from?.weight} step={WEIGHT_STEP[units.weight]} min={0} read={(t) => upTo(WEIGHT_MAX)(readWeight(t))} write={String} onValue={(x) => put({ weight: x, weightUnit: x === undefined ? undefined : units.weight })} onEnter={enter(false)} onLeave={leave} />,
    reps: () => <StepField key="r" label={`${label}, reps`} value={v.reps} offer={from?.reps} step={1} min={1} read={(t) => { const x = upTo(REPS_MAX)(readNumber(t)); return x !== null && Number.isInteger(x) ? x : null; }} write={String} onValue={(x) => put({ reps: x })} onEnter={enter(true)} onLeave={leave} />,
    distance: () => <StepField key="d" label={`${label}, distance in ${distance === "m" ? "metres" : distance}`} value={v.distance} offer={from?.distance} step={DISTANCE_STEP[distance]} min={0.001} read={(t) => upTo(DISTANCE_MAX[distance])(readNumber(t))} write={String} onValue={(x) => put({ distance: x, distanceUnit: x === undefined ? undefined : distance })} onEnter={enter(false)} onLeave={leave} />,
    time: () => <StepField key="t" label={`${label}, time${kind === "distance" ? " in minutes" : " in seconds"}`} value={v.seconds} offer={from?.seconds} step={kind === "distance" ? 60 : 5} min={1} read={(t) => upTo(SECONDS_MAX)(readTime(t, bareTime(kind)))} write={clock} onValue={(x) => put({ seconds: x })} onEnter={enter(true)} onLeave={leave} />,
  };
  const says = offer && !isBlank(offer) ? setText(kind, from ?? {}) : "";
  return (
    <li ref={row} class="set" data-kind={kind} data-warm={warm || undefined} data-last={hasLast ? "" : undefined}>
      <button type="button" class="set-n num" aria-pressed={warm} aria-label={`${label}: warm-up`} title={warm ? "A warm-up: it counts for no best. Press to make it count" : "Press for a warm-up"} onClick={turn}>{warm ? "W" : n}</button>
      <span class="set-last num muted">{kind === "time" && before ? timeWords(before.seconds ?? 0) : last ?? ""}</span>
      {kind === "weight" ? [fields.weight(), fields.reps()] : kind === "reps" ? fields.reps() : kind === "time" ? fields.time() : [fields.distance(), fields.time()]}
      <button type="button" class="tick" data-done={done || undefined} aria-pressed={done} aria-label={done ? `${label} done, ${setText(kind, v)}` : says ? `${label}: write down ${says}` : `${label}: write it down`} title={done ? "Clear this set" : says || "Fill in this set"} onClick={tick}><span ref={mark} class="tick-mark"><Icon name="check" size={16} stroke={2} /></span></button>
    </li>
  );
}
