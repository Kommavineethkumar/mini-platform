// Tasks that come round (Labs): the line at the top of the board, the list it opens, and the box that sets how often a task
// comes round. Nothing is added without a press, and each piece says that only this device knows.
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, ErrorNote, NumberField, Radio } from "@mini/kit";
import { mini } from "@mini/sdk";
import { assigneeName, isBotTask, missingRequired } from "./core";
import type { BoardData, FieldDef, FieldValues, Task } from "./core";
import type { CopyFrom } from "./duplicate";
import { FieldControl } from "./fields";
import { useFocusAfter } from "./keepPlace";
import type { NewTask } from "./portal";
import { MAX_DAYS, MAX_RULES, MONTH, TWO_WEEKS, WEEK, dealtWith, everyWords, firstTime, fromSeed, longDay, missedWords, nextAfter, realDay, roundLine, ruleOf, seedOf, whoKnows, withRule, withoutRule } from "./comesRound";
import type { Every, Rule } from "./comesRound";
import { addRound, copyFor } from "./roundOnce";
import type { RoundEnd } from "./roundOnce";
import type { DueRule, Rounds } from "./useRounds";

const newId = (): string => `r_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/** This window, for the others that keep the same rules. */
const WINDOW = newId();

export function RoundNotice({ rounds, today, personal, onLook }: { rounds: Rounds; today: string; personal: boolean; onLook: () => void }) {
  return (
    <div class="tb-since">
      <Banner icon="refresh" title={roundLine(rounds.due, today)} onDismiss={rounds.dismiss} dismissLabel="Not now" action={<Button size="sm" onClick={onLook}>Look</Button>}>
        <span class="muted">{whoKnows(personal)}</span>
      </Banner>
    </div>
  );
}

const UNKEPT = "This could not be kept on this device, so nothing changed. Try again.";

type Often = "week" | "two" | "month" | "days";
const oftenOf = (e: Every): Often => (e.unit === "month" ? "month" : e.n === 7 ? "week" : e.n === 14 ? "two" : "days");
const sameEvery = (a: Every, b: Every): boolean => a.unit === "month" ? b.unit === "month" : b.unit === "day" && a.n === b.n;

/** "Comes round…" in a task's menu. */
export function RoundSetting({ task, rounds, today, personal, onClose }: { task: Task; rounds: Rounds; today: string; personal: boolean; onClose: () => void }) {
  const rule = rounds.kept ? ruleOf(rounds.kept, task.id) : undefined;
  const [often, setOften] = useState<Often>(rule ? oftenOf(rule.every) : "week");
  const [days, setDays] = useState<number | null>(rule?.every.unit === "day" ? rule.every.n : 10);
  // The days it can count from, each once: the one it has, the task's own date, and today.
  const starts = [...new Set([rule?.from, task.due, today].filter(realDay))];
  const [from, setFrom] = useState(starts[0] ?? today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const every: Every | null = often === "week" ? WEEK : often === "two" ? TWO_WEEKS : often === "month" ? MONTH : days !== null && Number.isInteger(days) && days >= 1 && days <= MAX_DAYS ? { unit: "day", n: days } : null;
  const as = rule && every && sameEvery(rule.every, every) && rule.from === from;
  const next = !every ? null : as ? rule.next : firstTime(every, from, today, task.due);
  const startWords = (d: string) => (d === rule?.from ? `${longDay(d)}, as it is now` : d === task.due ? `Its due date, ${longDay(d)}` : `Today, ${longDay(d)}`);

  const keep = async (stop: boolean) => {
    if (saving || (!stop && (!every || !next))) return;
    setSaving(true); setError(null);
    let full = false;
    try {
      await rounds.change((k) => {
        const cur = ruleOf(k, task.id);
        if (stop) return cur ? withoutRule(k, cur.id) : null;
        if (!every || !next) return null;
        const set = withRule(k, { id: cur?.id ?? newId(), task: task.id, every, from, next, seed: seedOf(task), ...(cur?.trying ? { trying: cur.trying } : {}) });
        full = !set;
        return set;
      });
      if (full) { setError(`There is room for ${MAX_RULES} on one board. Stop one that you no longer need first.`); setSaving(false); return; }
      mini.ui.toast(stop || !every || !next ? "This task does not come round any more." : `${everyWords(every)}. Next ${next <= today ? "today" : `on ${longDay(next)}`}.`);
      onClose();
    } catch {
      setError(UNKEPT);
      setSaving(false);
    }
  };

  return (
    <Dialog title="Comes round" sub={task.title} width={440} onClose={onClose} footer={<>
      {rule && <Button disabled={saving} onClick={() => void keep(true)}>Stop it</Button>}
      <span class="grow" />
      <Button disabled={saving} onClick={onClose}>Cancel</Button>
      <Button kind="primary" disabled={!every || saving || !!as} onClick={() => void keep(false)}>Save</Button>
    </>}>
      <div class="lst">
        {error && <ErrorNote error={error} />}
        <fieldset class="rnd-set" disabled={saving}>
          <legend class="lbl">How often</legend>
          <Radio name="rnd-often" checked={often === "week"} onChange={() => setOften("week")} label="Every week" />
          <Radio name="rnd-often" checked={often === "two"} onChange={() => setOften("two")} label="Every two weeks" />
          <Radio name="rnd-often" checked={often === "month"} onChange={() => setOften("month")} label="Every month" />
          <Radio name="rnd-often" checked={often === "days"} onChange={() => setOften("days")} label="Every few days" />
          {often === "days" && <NumberField label="Number of days" value={days} min={1} max={MAX_DAYS} step={1} unit="days" onInput={setDays} {...(every ? {} : { error: `A whole number from 1 to ${MAX_DAYS}.` })} />}
        </fieldset>
        {starts.length > 1 && <fieldset class="rnd-set" disabled={saving}>
          <legend class="lbl">Counted from</legend>
          {starts.map((d) => <Radio key={d} name="rnd-from" checked={from === d} onChange={() => setFrom(d)} label={startWords(d)} />)}
        </fieldset>}
        {every && next && <p class="lst-note" role="status">{next <= today ? "Next today" : `Next on ${longDay(next)}`}, then {longDay(nextAfter(every, from, next < today ? today : next))}.{every.unit === "month" && Number(from.slice(8)) > 28 ? " A shorter month has it on its last day." : ""}</p>}
        <p class="lst-hint muted">On that day this board offers you a new copy of the task, with its steps open again. Nothing is added until you press Add. {whoKnows(personal)}</p>
      </div>
    </Dialog>
  );
}

export interface RoundListProps {
  rounds: Rounds; data: BoardData; meId: string; personal: boolean; today: string; agents: string[]; required: FieldDef[]; doneColumn: string | undefined;
  /** What Duplicate goes by, for a board as it was just read. */
  from: (board: BoardData, today: string) => CopyFrom;
  onRead: () => Promise<BoardData>;
  onMake: (t: NewTask) => Promise<Task>;
  onFound: (t: Task) => void;
  onOpen: (id: string) => void;
  onClose: () => void;
}
type End = Extract<RoundEnd, { kind: "on-board" }> | { kind: "skipped" | "stopped"; before: Rule };

/** What "Look" opens: each task whose day has come, with a copy to add, to skip this time, or to stop. */
export function RoundList(p: RoundListProps) {
  const { rounds, data, today } = p;
  // A row stays where it is once it was answered, so nothing moves under the pointer.
  const [rows, setRows] = useState<DueRule[]>(rounds.due);
  useEffect(() => setRows((was) => [...was.map((r) => rounds.due.find((d) => d.rule.id === r.rule.id) ?? r), ...rounds.due.filter((d) => !was.some((r) => r.rule.id === d.rule.id))]), [rounds.due]);
  const [ends, setEnds] = useState<ReadonlyMap<string, End>>(new Map());
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const [values, setValues] = useState<ReadonlyMap<string, FieldValues>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const latest = useRef(p);
  latest.current = p;
  const running = useRef(false);
  const focusAfter = useFocusAfter();
  const box = useRef<HTMLUListElement>(null);
  const toRow = (id: string) => focusAfter(() => [...box.current?.querySelectorAll<HTMLElement>("[data-round]") ?? []].find((n) => n.dataset.round === id)?.querySelector<HTMLElement>("button:not(:disabled)"));

  const column = (id: string) => data.board.columns.find((c) => c.id === id)?.name ?? "the board";
  const again = (r: Rule) => ` It comes round again on ${longDay(nextAfter(r.every, r.from, today))}.`;
  const words = (r: Rule, e: End): string => {
    if (e.kind === "skipped") return `Skipped.${again(r)}`;
    if (e.kind !== "on-board") return "Stopped. It does not come round any more.";
    const on = e.new ? `Added to ${column(e.task.column)}, due today.` : `It was on the board already, in ${column(e.task.column)}, so nothing was added.`;
    return `${on}${e.kept ? again(r) : " This device could not note that, so it may be offered once more."}`;
  };
  const start = (id: string): boolean => {
    if (running.current) return false;
    running.current = true; setBusy(id);
    setErrors((m) => { const next = new Map(m); next.delete(id); return next; });
    return true;
  };
  const stop = (id: string, r: Rule, end: End | null, error?: string) => {
    running.current = false;
    if (!live.current) {
      // The list was closed on the way: said where it can still be read.
      if (error) mini.ui.toastError(`${r.seed.title}: ${error}`);
      else if (end?.kind === "on-board") mini.ui.toast(`${r.seed.title}: ${words(r, end)}`);
      return;
    }
    setBusy(null);
    if (end) { setEnds((m) => new Map([...m, [id, end]])); setSaid(`${r.seed.title}: ${words(r, end)}`); }
    if (error) setErrors((m) => new Map([...m, [id, error]]));
    toRow(id);
  };

  const add = async (r: Rule) => {
    if (!start(r.id)) return;
    const now = latest.current;
    const end = await addRound({ window: WINDOW, read: now.onRead, make: now.onMake, found: now.onFound, change: now.rounds.change, copy: now.from }, r, values.get(r.id) ?? {})
      .catch((e): RoundEnd => ({ kind: "not", error: e instanceof Error ? e.message : "Something went wrong. Try again." }));
    if (end.kind === "on-board") { latest.current.rounds.settled(r); stop(r.id, r, end); }
    else stop(r.id, r, null, end.kind === "not" ? end.error : undefined);
  };
  const answer = async (r: Rule, kind: "skipped" | "stopped") => {
    if (!start(r.id)) return;
    let before: Rule | undefined;
    try {
      await rounds.change((k) => {
        before = k.rules.find((x) => x.id === r.id && x.next === r.next);
        return !before ? null : kind === "stopped" ? withoutRule(k, r.id) : withRule(k, dealtWith(before, today));
      });
      stop(r.id, r, before ? { kind, before } : null);
    } catch { stop(r.id, r, null, UNKEPT); }
  };
  const undo = async (r: Rule, end: End) => {
    if (end.kind === "on-board" || !start(r.id)) return;
    try {
      await rounds.change((k) => {
        const now = k.rules.find((x) => x.id === r.id);
        return end.kind === "stopped" ? (now ? null : withRule(k, end.before)) : now && now.next === dealtWith(end.before, today).next ? withRule(k, end.before) : null;
      });
      if (live.current) { setEnds((m) => { const next = new Map(m); next.delete(r.id); return next; }); setSaid(""); }
      stop(r.id, r, null);
    } catch { stop(r.id, r, null, UNKEPT); }
  };

  const from = p.from(data, today);
  return (
    <Dialog title="Comes round" width={560} onClose={p.onClose} footer={<><span class="grow muted rnd-who">{whoKnows(p.personal)}</span><Button onClick={p.onClose}>Close</Button></>}>
      <span class="tb-sr" role="status">{said}</span>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
      <ul ref={box} class="rnd-rows" role="list">{rows.map((row) => {
        const { rule: r } = row, end = ends.get(r.id), error = errors.get(r.id), last = data.tasks.find((t) => t.id === r.task), title = last?.title ?? r.seed.title;
        const waits = !end && (busy === r.id || rounds.due.some((d) => d.rule.id === r.id));
        const copy = copyFor(r, data.tasks, from, values.get(r.id));
        const need = missingRequired(p.required, copyFor(r, data.tasks, from).fields as FieldValues ?? {});
        const missing = missingRequired(need, values.get(r.id) ?? {});
        const was = last ?? fromSeed(r), had = !!was.assignee || !!was.assigneeLabel;
        const notes = [
          missedWords(row, today),
          !last ? "The last one is no longer on this board, so the copy is made from what this device kept of it." : last.column !== p.doneColumn ? `The last one is still open, in ${column(last.column)}${last.due === today ? ", and is due today too" : ""}.` : "",
          had && !copy.assignee ? (isBotTask(was) ? "A bot had the last one. The copy is left without an assignee." : `${assigneeName(was)} is not on this board any more. The copy is left without an assignee.`) : "",
        ].filter(Boolean);
        return (
          <li key={r.id} class="rnd-row" data-round={r.id}>
            <span class="lst-t">{title}</span>
            {end ? <p class="lst-hint">{words(r, end)}</p>
              : !waits ? <p class="lst-hint muted">This one was dealt with in another window.</p>
              : <>
                <p class="lst-hint">{everyWords(r.every)}. The copy goes to {column(copy.column ?? "")}{copy.assignee ? ` with ${assigneeName(was)}` : ""}, due today.</p>
                {notes.map((n) => <p key={n} class="lst-hint muted">{n}</p>)}
                {need.map((d) => { const fid = `rnd-${r.id}-${d.id}`; return (
                  <div class="quick-f" key={d.id}>
                    <label id={`${fid}-l`} for={fid} class="lbl">{d.name} <span class="req" aria-hidden="true">*</span><span class="sr-only"> required</span></label>
                    <FieldControl def={d} value={values.get(r.id)?.[d.id]} onChange={(v) => setValues((m) => new Map([...m, [r.id, { ...m.get(r.id), [d.id]: v }]]))} people={data.people} agents={p.agents} meId={p.meId} id={fid} disabled={busy === r.id} />
                  </div>
                ); })}
              </>}
            {error && <ErrorNote error={error} />}
            {end?.kind === "on-board" ? <span class="rnd-acts"><Button size="sm" label={`Open ${title}`} onClick={() => p.onOpen(end.task.id)}>Open</Button></span>
              : end ? <span class="rnd-acts"><Button size="sm" label={`Undo: ${title}`} disabled={busy !== null} onClick={() => void undo(r, end)}>Undo</Button></span>
              : waits && <span class="rnd-acts">
                <Button size="sm" kind={rows.length === 1 ? "primary" : undefined} busy={busy === r.id} disabled={(busy !== null && busy !== r.id) || missing.length > 0} label={missing.length ? `Fill in ${missing.map((m) => m.name).join(", ")} first` : `Add ${title}`} onClick={() => void add(r)}>Add</Button>
                <Button size="sm" disabled={busy !== null} label={`Skip this time: ${title}`} onClick={() => void answer(r, "skipped")}>Skip this time</Button>
                <Button size="sm" kind="ghost" disabled={busy !== null} label={`Stop: ${title}`} onClick={() => void answer(r, "stopped")}>Stop</Button>
              </span>}
          </li>
        );
      })}</ul>
    </Dialog>
  );
}
