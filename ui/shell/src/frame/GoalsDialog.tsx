// What a workspace or project is working toward (docs/design/project-starters.md, "Goals"): each goal with how far it is by the work it
// is linked to, and the form that adds or changes one. How far is never typed in, and nothing here is about who did what.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Empty, ErrorNote, Field, ListRow, Skeleton, Waiting, useMakesRoom } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { useRowMotion } from "../pages/common/hooks";
import { SaidWhenSettled } from "../pages/common/said";
import { GOALS_MAX, GOAL_TITLE, LINKS_MAX, cleanGoal, dueWords, farOf, farWords, inside, isLate, sameGoal, type Far, type Goal, type GoalWords, type Piece } from "../state/goals";
import { closeGoals, dropGoal, goalsRead, goalsSheet, keepGoal, markReached, readGoals, undoGoal, type Goals, type Kept } from "../state/goalsStore";
import { canUse, goalWordsOf, lookGoalWords, handToCheckins } from "../state/goalWords";
import { openLooks } from "../state/lookBackStore";
import { openItemOf } from "../state/itemDiscussions";
import { viaWords } from "../state/itemThreadLogic";
import { STARTER_APPS } from "../state/starterApps";
import { placeName, placeWord, starterAppHere } from "../state/starters";
import { toast } from "../state/store";
import { openWeek } from "../state/weekRecapStore";
import { loadShelf, rowsOf, type ShelfRow } from "../state/teamShelf";
import { dayFromKey } from "../state/starterSets";
import { dayWords } from "../state/storySoFar";
import { focusFrontView } from "./focusReturn";
import { GoalBar } from "./GoalBar";
import "./teamSheet.css";
import "./goals.css";

export function GoalsDialog() {
  const it = goalsSheet.value;
  return it ? <Sheet key={it.scope.key} scope={it.scope} at={it.at} /> : null;
}

const NONE: GoalWords = { title: "", tasks: [], milestones: [], shelf: [] };
const cut = (v: string): string => [...v].slice(0, GOAL_TITLE).join("");
/** "today", "Fri 9 Jan" */
const dayOf = (key: string, now: number): string => { const d = dayFromKey(key); return d ? inside(dayWords(d, now)) : key; };

function Sheet({ scope, at }: { scope: CollabScope; at?: string }) {
  const place = placeName(scope), word = placeWord(scope), may = scope.capabilities.canWrite, [now] = useState(() => Date.now());
  const [read, setRead] = useState<Goals | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [form, setForm] = useState<{ was: Goal | null; words: GoalWords } | null>(null), [open, setOpen] = useState<string | null>(at ?? null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  const live = useRef(true), box = useRef<HTMLDivElement>(null), go = useRef(at ? `[data-goal="${at}"] h3` : "");
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const again = async () => { const r = await readGoals(scope).catch(() => null); if (live.current && r) setRead(r); return r; };
  // What a teammate changes, and work that moves on the board, comes in here too.
  const seen = goalsRead.value;
  useEffect(() => {
    setFailed(false);
    readGoals(scope).then((r) => { if (live.current) setRead(r); }, () => { if (live.current) setFailed(true); });
    void loadShelf(scope); void lookGoalWords(scope);
  }, [turn, seen]);
  useEffect(() => { if (go.current && box.current) { const el = box.current.querySelector<HTMLElement>(go.current); if (el) { go.current = ""; el.focus(); } } });

  // A goal that is reached travels to "Reached lately", and back when it is opened again.
  useRowMotion(box, read && !form ? [...read.open, ...read.reached].map((g) => g.id) : undefined, { selector: "[data-goal-row]" });

  const say = (text: string, kept: Kept) => toast(text, { action: "Undo", undo: true, onAction: () => { void undoGoal(scope, kept).then(again); } });
  /** Do something to a goal, and show the list as it is then. */
  const act = async (what: () => Promise<Kept>, said: string, then: string) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      const kept = await what();
      say(said, kept);
      await again();
      if (live.current) { go.current = then.replace("$", kept.id); setForm(null); }
    } catch (e) {
      const r = await again();
      if (!live.current) { toast((e as Error).message, { icon: "warn" }); return; }
      // What is there now comes first, so that the next save goes over that. A goal that was taken out is saved as a new one.
      if (r && form?.was) setForm({ ...form, was: [...r.open, ...r.reached].find((g) => g.id === form.was?.id) ?? null });
      setError((e as Error).message);
    } finally { if (live.current) setBusy(false); }
  };
  const edit = (was: Goal | null) => { setError(undefined); go.current = ".goals-words input"; setForm({ was, words: was ? cleanGoal(was) : NONE }); };
  const back = () => { setError(undefined); go.current = form?.was ? `[data-goal="${form.was.id}"] h3` : ""; setForm(null); };

  const changed = !!form && !sameGoal(form.words, form.was ?? NONE), full = (read?.open.length ?? 0) >= GOALS_MAX;
  if (form && read) return (
    <Dialog class="goals" title={form.was ? "Change this goal" : `A goal for ${place}`} sub="How far it is comes from the work you link." width={620} typed={changed} onClose={busy ? undefined : closeGoals} footer={<>
      <Button onClick={back} disabled={busy}>Back</Button>
      <Button kind="primary" disabled={busy || !changed || !form.words.title.trim()} onClick={() => void act(() => keepGoal(scope, form.words, form.was), form.was ? "Goal changed" : `Everyone in ${place} can see this goal now`, `[data-goal="$"] h3`)}>{busy ? "Saving…" : "Save goal"}</Button>
    </>}>
      <div ref={box}><Form words={form.words} read={read} rows={rowsOf(scope)} word={word} now={now} busy={busy} onChange={(words) => { setForm({ ...form, words }); setError(undefined); }} />
        {form.was && <Button class="goals-out" size="sm" kind="ghost" icon="trash" disabled={busy} onClick={() => void act(() => dropGoal(scope, form.was as Goal), "Goal taken out. Its work stays where it is", "")}>Take this goal out</Button>}</div>
      <ErrorNote error={error} />
    </Dialog>
  );
  return (
    <Dialog class="goals" title={`Goals in ${place}`} sub={`What this ${word} is working toward, by the work that is finished.`} width={620} onClose={busy ? undefined : closeGoals} footer={<>
      <Button class="goals-aside flush" kind="ghost" disabled={busy} onClick={() => { closeGoals(); openWeek(scope); }}>How the week went…</Button>
      <Button onClick={closeGoals} disabled={busy}>Close</Button>
      {may && read && !failed && !!(read.open.length || read.reached.length) && <Button kind="primary" icon="plus" disabled={busy || full} title={full ? `${GOALS_MAX} goals are the most at one time` : undefined} onClick={() => edit(null)}>Add a goal</Button>}
    </>}>
      {!read ? (failed
        ? <Empty icon="warn" title={`Mini could not read this ${word}`} sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
        : <Waiting class="goals-wait" role="status" aria-label={`Reading the goals in ${place}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
      ) : <div ref={box}>
        {read.open.length ? (
          <ul class="goals-list" aria-label="Goals">{read.open.map((g) => (
            <One key={g.id} goal={g} far={farOf(g, read.work)} rows={rowsOf(scope).filter((r) => g.shelf.includes(r.id))} scope={scope} now={now} may={may} busy={busy} open={open === g.id} onOpen={(on) => setOpen(on ? g.id : null)}
              onChange={() => edit(g)} onReached={() => void act(() => markReached(scope, g, true), `“${g.title}” is reached`, "")} />
          ))}</ul>
        ) : <Empty icon="flag" title={read.reached.length ? "No goal is open" : "No goals yet"} sub={may ? "Say what you want to get done, and link the tasks that get you there." : `Someone who can change this ${word} can add one.`}
          action={may && !read.reached.length ? <Button kind="primary" icon="plus" disabled={busy} onClick={() => edit(null)}>Add a goal</Button> : undefined} />}
        {full && may && <p class="goals-far">{GOALS_MAX} goals are the most at one time.</p>}
        {read.reached.length > 0 && (
          <section class="goals-reached" aria-labelledby="goals-reached">
            <h3 id="goals-reached">Reached lately</h3>
            <ul>{read.reached.map((g) => (
              <li key={g.id} data-goal-row="" data-flip-key={g.id}><div>{g.title}<small>{dueWords(g, now)}</small></div>
                {may && <Button size="sm" kind="ghost" label={`Look back on “${g.title}”`} disabled={busy} onClick={() => { closeGoals(); openLooks(scope, { start: g.title }); }}>Look back</Button>}
                {may && <Button size="sm" kind="ghost" label={`Open “${g.title}” again`} disabled={busy || full} onClick={() => void act(() => markReached(scope, g, false), "This goal is open again", `[data-goal="$"] h3`)}>Open again</Button>}</li>
            ))}</ul>
          </section>
        )}
        <ErrorNote error={error} />
      </div>}
    </Dialog>
  );
}

const PIECES = 8;
function One({ goal, far, rows, scope, now, may, busy, open, onOpen, onChange, onReached }: { goal: Goal; far: Far; rows: readonly ShelfRow[]; scope: CollabScope; now: number; may: boolean; busy: boolean; open: boolean; onOpen: (on: boolean) => void; onChange: () => void; onReached: () => void }) {
  const [all, setAll] = useState(false), has = far.total + rows.length > 0, all_ = far.total > 0 && far.done === far.total, due = dueWords(goal, now), via = viaWords(goal.via);
  const pieces = all || far.pieces.length <= PIECES + 1 ? far.pieces : far.pieces.slice(0, PIECES), board = starterAppHere(STARTER_APPS.task.id);
  const card = useRef<HTMLLIElement>(null), long = pieces.length > PIECES + 1;
  useMakesRoom(card, open && has ? (long ? "all" : "some") : "", long ? `.goals-work > :nth-child(n + ${PIECES + 1})` : ".goals-work");
  const go = (ok: boolean, title: string) => { if (ok) { closeGoals(); focusFrontView(); } else toast(`“${title}” could not be opened here`, { icon: "warn" }); };
  const piece = (p: Piece) => (
    <ListRow size="lg" icon={p.done ? "check" : p.kind === "milestone" ? "flag" : "clock"} title={p.title} sub={p.done ? "Finished" : p.due ? `Due ${dayOf(p.due, now)}` : "Still open"}
      {...(p.kind === "task" && board ? { onClick: () => go(openItemOf({ appId: STARTER_APPS.task.id, key: p.id }, scope), p.title) } : {})} />
  );
  return (
    <li ref={card} class="goals-one" data-goal={goal.id} data-goal-row="" data-flip-key={goal.id}>
      <h3 tabIndex={-1}>{goal.title}</h3>
      <GoalBar done={far.done} total={far.total} />
      <p class="goals-far"><span>{farWords(far)}</span>{due && <span class="goal-due" data-late={isLate(goal, now) && !all_ ? "" : undefined}>{due}</span>}{via && <span>Added via {via}</span>}</p>
      {goalWordsOf(scope, goal.id) && <p class="goals-far">In check-ins: {goalWordsOf(scope, goal.id)}</p>}
      {open && has && (
        <ul class="team-list goals-work" aria-label={`The work for “${goal.title}”`}>
          {pieces.map((p) => <li key={`${p.kind}:${p.id}`} data-done={p.done ? "" : undefined}>{piece(p)}</li>)}
          {rows.map((r) => <li key={r.id}><ListRow size="lg" icon="bookmark" title={r.title} sub={`${r.app ?? "An app that is not here"}, on the team shelf`} {...(r.blocked ? {} : { onClick: () => { if (r.open()) { closeGoals(); focusFrontView(); } } })} /></li>)}
        </ul>
      )}
      {open && pieces.length < far.pieces.length && <div class="goals-acts"><Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show {far.pieces.length - pieces.length} more</Button></div>}
      <div class="goals-acts">
        {has && <Button size="sm" kind="ghost" expanded={open} label={`${open ? "Hide" : "Show"} the work for “${goal.title}”`} onClick={() => onOpen(!open)}>{open ? "Hide the work" : "Show the work"}</Button>}
        {may && <Button size="sm" kind="ghost" label={`Change “${goal.title}”`} disabled={busy} onClick={onChange}>Change</Button>}
        {canUse(scope) && (may || goalWordsOf(scope, goal.id) !== undefined) && <Button size="sm" kind="ghost" label={`${goalWordsOf(scope, goal.id) === undefined ? "Use" : "Open"} “${goal.title}” in check-ins`} disabled={busy} onClick={() => go(handToCheckins(goal), goal.title)}>{goalWordsOf(scope, goal.id) === undefined ? "Use in check-ins" : "Open in check-ins"}</Button>}
        {may && <Button size="sm" kind={all_ ? "" : "ghost"} label={`Mark “${goal.title}” as reached`} disabled={busy} onClick={onReached}>Mark as reached</Button>}
      </div>
    </li>
  );
}

const PICK_SHOWN = 12;
type Choice = { id: string; title: string; sub?: string };
function Form({ words, read, rows, word, now, busy, onChange }: { words: GoalWords; read: Goals; rows: readonly ShelfRow[]; word: string; now: number; busy: boolean; onChange: (w: GoalWords) => void }) {
  const [find, setFind] = useState(""), [wide, setWide] = useState(false), needle = find.trim().toLowerCase();
  // What is linked when the form opens stands first, so that it can be taken off without looking for it.
  const [first] = useState(() => new Set([...words.tasks, ...words.milestones, ...words.shelf]));
  const lead = (a: Choice, b: Choice) => Number(first.has(b.id)) - Number(first.has(a.id));
  const fits = (c: Choice) => !needle || c.title.toLowerCase().includes(needle);
  const work = (t: { id: string; title: string; done: boolean; due: string | null }): Choice => ({ id: t.id, title: t.title, ...(t.done ? { sub: "Finished" } : t.due ? { sub: `Due ${dayOf(t.due, now)}` } : {}) });
  const order = <T extends { done: boolean; due: string | null }>(all: Iterable<T>) => [...all].sort((a, b) => Number(a.done) - Number(b.done) || (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  const groups: { key: "milestones" | "tasks" | "shelf"; name: string; all: Choice[] }[] = [
    { key: "milestones", name: "Milestones, with every task in them", all: order(read.work.milestones.values()).map(work) },
    { key: "tasks", name: "Tasks", all: order(read.work.tasks.values()).map(work) },
    { key: "shelf", name: "On the team shelf, to have at hand", all: rows.map((r) => ({ id: r.id, title: r.title, ...(r.app ? { sub: r.app } : {}) })) },
  ];
  const total = groups.reduce((n, g) => n + g.all.length, 0), linked = words.tasks.length + words.milestones.length;
  const fitting = groups.reduce((n, g) => n + g.all.filter(fits).length, 0);
  const set = (key: "milestones" | "tasks" | "shelf", id: string, on: boolean) => onChange({ ...words, [key]: on ? [...words[key].filter((x) => x !== id), id].slice(-LINKS_MAX) : words[key].filter((x) => x !== id) });
  return (
    <div class="goals-form">
      <div class="goals-words">
        <Field label="What do you want to get done?" value={words.title} placeholder="Open the beta to everyone" disabled={busy} onInput={(v) => onChange({ ...words, title: cut(v) })} />
        <Field label="By (optional)" type="date" value={words.day ?? ""} disabled={busy} onInput={(v) => { const { day: _was, ...rest } = words; onChange(v ? { ...rest, day: v } : rest); }} />
      </div>
      <fieldset class="goals-pick" disabled={busy}>
        <legend>The work that gets you there</legend>
        {total === 0 ? <p>Nothing is on the board of this {word} yet. You can link work later.</p> : <>
          {total > PICK_SHOWN && <Field ariaLabel="Find work to link" icon="search" placeholder="Find a task, a milestone or something on the shelf" value={find} onInput={setFind} />}
          <div class="goals-pick-list">
            {groups.map((g) => {
              const all = g.all.filter(fits).sort(lead), shown = wide || needle ? all.slice(0, 100) : all.slice(0, Math.max(PICK_SHOWN / 2, all.filter((c) => first.has(c.id)).length));
              return shown.length > 0 && (
                <fieldset class="goals-group" key={g.key} aria-label={g.name}>
                  <h4>{g.name}</h4>
                  {shown.map((c) => <Checkbox key={c.id} checked={words[g.key].includes(c.id)} label={c.title} sub={c.sub} disabled={busy} onChange={(on) => set(g.key, c.id, on)} />)}
                </fieldset>
              );
            })}
            {!fitting && <p>Nothing here is called that.</p>}
            <SaidWhenSettled text={!needle ? "" : fitting ? `${fitting} found` : "Nothing here is called that."} />
          </div>
          {!wide && !needle && groups.some((g) => g.all.length > PICK_SHOWN / 2) && <Button class="goals-out" size="sm" kind="ghost" onClick={() => setWide(true)}>Show everything</Button>}
          <p role="status">{linked === 0 ? "Without work, a goal does not say how far it is." : farWords(farOf(words, read.work))}</p>
        </>}
      </fieldset>
    </div>
  );
}
